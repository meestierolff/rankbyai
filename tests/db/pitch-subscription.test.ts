import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import Stripe from "stripe";
import { admin, anon, closePool, createTestUser, deleteTestUsers, resetData, sql, type TestUser } from "./helpers";
import { startCheckout, type CheckoutDeps, type CheckoutInput } from "@/lib/checkout";
import { claimEvent, handleStripeEvent, markEventProcessed } from "@/lib/stripe-webhook";
import { syncDueSubscriptions, type SubscriptionSnapshot } from "@/lib/pitch/subscription";
import { pitchPlanForSale, pitchPlanReady } from "@/lib/availability";

/**
 * The pitch plan as a Stripe subscription (slice B), without a Stripe account: a fake client records
 * the checkout we would open, and signed events stand in for Stripe's webhook deliveries.
 */
const SECRET = "whsec_test_" + randomUUID().replace(/-/g, "");
const verifier = new Stripe("sk_test_signature_verification_only");
const DAY = 86_400;
const T0 = Math.floor(Date.UTC(2026, 11, 1, 10) / 1000); // 1 Dec 2026 10:00 UTC

let u: TestUser;

function signedEvent(type: string, object: Record<string, unknown>): Stripe.Event {
  const payload = JSON.stringify({ id: `evt_${randomUUID()}`, object: "event", type, data: { object } });
  const header = verifier.webhooks.generateTestHeaderString({ payload, secret: SECRET });
  return verifier.webhooks.constructEvent(payload, header, SECRET);
}

const snapshots = new Map<string, SubscriptionSnapshot | null>();
const purchases: unknown[] = [];
async function deliver(event: Stripe.Event) {
  if ((await claimEvent(admin, event)) === "skip") return { skipped: true as const };
  const outcome = await handleStripeEvent(event, { admin, onPurchase: (p) => void purchases.push(p), getSubscription: async (id) => snapshots.get(id) ?? null });
  await markEventProcessed(admin, event.id);
  return { skipped: false as const, outcome };
}

const session = (over: Record<string, unknown> = {}) => ({
  id: `cs_test_${randomUUID()}`, object: "checkout.session", mode: "subscription", payment_status: "paid", payment_intent: null,
  subscription: "sub_test_1", customer: "cus_test_9", created: T0, amount_subtotal: 4900, amount_total: 4900, currency: "usd",
  total_details: { amount_tax: 0, amount_discount: 0, amount_shipping: 0 }, customer_details: { email: u.email },
  metadata: { app: "rankbyai", workspace_id: u.workspaceId, user_id: u.id, product_key: "pitch_10" },
  ...over,
});
const snap = (over: Partial<SubscriptionSnapshot> = {}): SubscriptionSnapshot => ({
  id: "sub_test_1", status: "active", cancelAtPeriodEnd: false, periodStart: T0, periodEnd: T0 + 31 * DAY, customerId: "cus_test_9", tier: "pitch_10", app: "rankbyai", ...over,
});
const plan = async () => (await sql<{ status: string; source: string; tier: string; reports_per_month: number; period_start: Date; period_end: Date; rollover: number; stripe_subscription_id: string | null; cancel_at_period_end: boolean }>(
  "select status, source, tier, reports_per_month, period_start, period_end, rollover, stripe_subscription_id, cancel_at_period_end from public.pitch_plans where workspace_id = $1", [u.workspaceId]))[0];
const iso = (unix: number) => new Date(unix * 1000).toISOString();

beforeAll(async () => {
  await resetData();
});
beforeEach(async () => {
  await resetData();
  u = await createTestUser("pitchsub");
  snapshots.clear();
  snapshots.set("sub_test_1", snap());
  purchases.length = 0;
});
afterAll(async () => {
  await resetData();
  await deleteTestUsers();
  await closePool();
});

describe("pitch plan checkout", () => {
  const created: Stripe.Checkout.SessionCreateParams[] = [];
  const deps = (over: Partial<CheckoutDeps["products"]> = {}): CheckoutDeps => ({
    admin, siteUrl: "http://localhost:3100",
    products: { lifetimeProductId: "prod_test_lifetime", pitch10PriceId: "price_test_p10", pitch30PriceId: "price_test_p30", ...over },
    stripe: { checkout: { sessions: {
      create: async (params: Stripe.Checkout.SessionCreateParams) => { created.push(params); const id = `cs_test_${randomUUID()}`; return { id, url: `https://checkout.stripe.test/${id}` } as unknown as Stripe.Response<Stripe.Checkout.Session>; },
      retrieve: async () => { throw new Error("not used"); },
    } } } as unknown as CheckoutDeps["stripe"],
  });
  const input = (): CheckoutInput => ({ userId: u.id, email: u.email, workspaceId: u.workspaceId, workspacePlan: "locked", productKey: "pitch_10" });

  it("opens a monthly subscription checkout with only the parameters subscription mode allows", async () => {
    created.length = 0;
    const r = await startCheckout(input(), deps());
    expect(r).toMatchObject({ status: 200, body: { price_cents: 4900 } });
    const p = created[0];
    expect(p.mode).toBe("subscription");
    expect(p.line_items).toEqual([{ quantity: 1, price: "price_test_p10" }]);
    expect(p).not.toHaveProperty("customer_creation");
    expect(p).not.toHaveProperty("invoice_creation");
    expect(p).not.toHaveProperty("payment_intent_data");
    expect(p.subscription_data?.metadata).toMatchObject({ app: "rankbyai", workspace_id: u.workspaceId, product_key: "pitch_10" });
    expect(p.customer_email).toBe(u.email);
    expect(p.cancel_url).toBe("http://localhost:3100/app/pitch");
  });

  it("is closed without its price, and a workspace cannot subscribe twice", async () => {
    expect(await startCheckout(input(), deps({ pitch10PriceId: undefined }))).toMatchObject({ status: 503, body: { error: "plan_not_configured" } });
    await sql("insert into public.pitch_plans (workspace_id, tier, reports_per_month, status, source, period_start, period_end) values ($1, 'pitch_10', 10, 'active', 'stripe', now(), now() + interval '1 month')", [u.workspaceId]);
    expect(await startCheckout(input(), deps())).toMatchObject({ status: 409, body: { error: "already_subscribed" } });
    // An operator-switched trial can still be turned into a subscription.
    await sql("update public.pitch_plans set source = 'admin' where workspace_id = $1", [u.workspaceId]);
    expect((await startCheckout(input(), deps())).status).toBe(200);
  });

  it("goes on sale only when the owner switches it on and everything it needs is there", () => {
    expect(pitchPlanForSale(undefined)).toBe(false);
    expect(pitchPlanForSale("1")).toBe(true);
    const ok = { checkout: true, pitch10PriceId: "p", pitch30PriceId: "q", dataKey: true, aiKeys: 3, forSale: true };
    expect(pitchPlanReady(ok)).toBe(true);
    expect(pitchPlanReady({ ...ok, forSale: false })).toBe(false);
    expect(pitchPlanReady({ ...ok, pitch30PriceId: undefined })).toBe(false);
    expect(pitchPlanReady({ ...ok, aiKeys: 2 })).toBe(false);
  });
});

describe("pitch plan webhook", () => {
  it("the first payment records one order and switches the plan on for the month Stripe bills; a replay changes nothing", async () => {
    const before = (await anon().from("ladder_state").select("*").single()).data;
    const event = signedEvent("checkout.session.completed", session());
    const r = await deliver(event);
    expect(r).toMatchObject({ skipped: false, outcome: { handled: true } });
    const p = await plan();
    expect(p).toMatchObject({ status: "active", source: "stripe", tier: "pitch_10", reports_per_month: 10, rollover: 0, stripe_subscription_id: "sub_test_1" });
    expect(p.period_start.toISOString()).toBe(iso(T0));
    expect(p.period_end.toISOString()).toBe(iso(T0 + 31 * DAY));
    const orders = await sql<{ product_key: string; amount_cents: number; stripe_subscription_id: string; ladder_seat: number | null }>("select product_key, amount_cents, stripe_subscription_id, ladder_seat from public.orders where workspace_id = $1", [u.workspaceId]);
    expect(orders).toEqual([{ product_key: "pitch_10", amount_cents: 4900, stripe_subscription_id: "sub_test_1", ladder_seat: null }]);
    expect(purchases).toHaveLength(1);
    const [{ stripe_customer_id }] = await sql<{ stripe_customer_id: string }>("select stripe_customer_id from public.workspaces where id = $1", [u.workspaceId]);
    expect(stripe_customer_id).toBe("cus_test_9");

    // Stripe sends the same session again (a new event id): no second order, no second purchase.
    await deliver(signedEvent("checkout.session.completed", { ...session(), id: (event.data.object as { id: string }).id }));
    expect(await sql("select 1 from public.orders where workspace_id = $1", [u.workspaceId])).toHaveLength(1);
    expect(purchases).toHaveLength(1);
    // The lifetime ladder and its public counter did not move.
    expect((await anon().from("ladder_state").select("*").single()).data).toEqual(before);
  });

  it("an order stored by a delivery that then failed still switches the plan on when Stripe retries", async () => {
    const s = session();
    await sql("insert into public.orders (workspace_id, user_id, product_key, amount_cents, stripe_checkout_session_id, stripe_subscription_id) values ($1, $2, 'pitch_10', 4900, $3, 'sub_test_1')", [u.workspaceId, u.id, s.id]);
    await deliver(signedEvent("checkout.session.completed", s));
    expect(await plan()).toMatchObject({ status: "active", stripe_subscription_id: "sub_test_1" });
    expect(purchases).toHaveLength(0); // the purchase was already counted with the order
  });

  it("without read access to the subscription, the first month runs from the payment", async () => {
    snapshots.set("sub_test_1", null);
    await deliver(signedEvent("checkout.session.completed", session()));
    const p = await plan();
    expect(p.period_start.toISOString()).toBe(iso(T0));
    expect(p.period_end.toISOString()).toBe("2027-01-01T10:00:00.000Z");
  });

  it("a paid renewal moves the plan to its next month and carries the unused reports once", async () => {
    await deliver(signedEvent("checkout.session.completed", session()));
    await sql("insert into public.pitch_slots (workspace_id, period_start, kind, status, niche) select $1, $2, 'auto', 'delivered', 'dentist' from generate_series(1, 3)", [u.workspaceId, iso(T0)]);
    const invoice = { id: "in_test_2", object: "invoice", billing_reason: "subscription_cycle", parent: { type: "subscription_details", subscription_details: { subscription: "sub_test_1", metadata: {} } }, lines: { object: "list", data: [{ period: { start: T0 + 31 * DAY, end: T0 + 62 * DAY } }] } };
    const r = await deliver(signedEvent("invoice.paid", invoice));
    expect(r).toMatchObject({ outcome: { handled: true, note: "pitch plan renewed" } });
    let p = await plan();
    expect(p.period_start.toISOString()).toBe(iso(T0 + 31 * DAY));
    expect(p.rollover).toBe(7);
    // The same invoice again, and the first invoice of a subscription: nothing moves.
    await deliver(signedEvent("invoice.paid", invoice));
    await deliver(signedEvent("invoice.paid", { ...invoice, id: "in_test_1", billing_reason: "subscription_create" }));
    await deliver(signedEvent("invoice.paid", { ...invoice, id: "in_test_3", billing_reason: "subscription_update", lines: { object: "list", data: [{ period: { start: T0 + 40 * DAY, end: T0 + 62 * DAY } }] } }));
    p = await plan();
    expect(p.period_start.toISOString()).toBe(iso(T0 + 31 * DAY));
    expect(p.rollover).toBe(7);
  });

  it("cancelling at period end, then the end itself; another site's subscription is left alone", async () => {
    await deliver(signedEvent("checkout.session.completed", session()));
    const sub = { id: "sub_test_1", object: "subscription", status: "active", cancel_at_period_end: true, customer: "cus_test_9", metadata: { app: "rankbyai", product_key: "pitch_10" }, items: { object: "list", data: [{ current_period_start: T0, current_period_end: T0 + 31 * DAY }] } };
    await deliver(signedEvent("customer.subscription.updated", sub));
    expect(await plan()).toMatchObject({ status: "active", cancel_at_period_end: true });
    await deliver(signedEvent("customer.subscription.deleted", { ...sub, status: "canceled" }));
    expect((await plan()).status).toBe("canceled");
    const other = await deliver(signedEvent("customer.subscription.updated", { ...sub, id: "sub_other_site" }));
    expect(other).toMatchObject({ outcome: { handled: false } });
  });

  it("a failed payment pauses the plan; the daily check renews it once Stripe confirms", async () => {
    await deliver(signedEvent("checkout.session.completed", session()));
    const sub = { id: "sub_test_1", object: "subscription", status: "past_due", cancel_at_period_end: false, customer: "cus_test_9", metadata: {}, items: { object: "list", data: [{ current_period_start: T0, current_period_end: T0 + 31 * DAY }] } };
    await deliver(signedEvent("customer.subscription.updated", sub));
    expect((await plan()).status).toBe("past_due");

    const after = new Date((T0 + 32 * DAY) * 1000);
    // Stripe cannot be read: nothing changes.
    expect(await syncDueSubscriptions(admin, async () => null, after)).toMatchObject({ checked: 1, changed: 0, unreadable: 1 });
    expect((await plan()).status).toBe("past_due");
    // Paid: the next month starts.
    const r = await syncDueSubscriptions(admin, async () => snap({ periodStart: T0 + 31 * DAY, periodEnd: T0 + 62 * DAY }), after);
    expect(r).toMatchObject({ checked: 1, changed: 1 });
    const p = await plan();
    expect(p.status).toBe("active");
    expect(p.period_start.toISOString()).toBe(iso(T0 + 31 * DAY));
  });
});

describe("cancel and keep", () => {
  /** A Stripe stand-in for subscriptions.update: records every call it executes. */
  const fake = (answer: (p: { cancel_at_period_end: boolean }) => { cancel_at_period_end: boolean; status: Stripe.Subscription.Status } = (p) => ({ cancel_at_period_end: p.cancel_at_period_end, status: "active" })) => {
    const calls: boolean[] = [];
    return { calls, client: { update: async (_id: string, p: { cancel_at_period_end: boolean }) => { calls.push(p.cancel_at_period_end); return answer(p); } } };
  };

  it("cancel, keep, cancel again: every call reaches Stripe and the plan follows", async () => {
    const { setCancelAtPeriodEnd } = await import("@/lib/pitch/subscription");
    await deliver(signedEvent("checkout.session.completed", session()));
    const f = fake();
    expect(await setCancelAtPeriodEnd(admin, f.client, u.workspaceId, true)).toMatchObject({ ok: true, cancelAtPeriodEnd: true });
    expect(await setCancelAtPeriodEnd(admin, f.client, u.workspaceId, false)).toMatchObject({ ok: true, cancelAtPeriodEnd: false });
    expect(await setCancelAtPeriodEnd(admin, f.client, u.workspaceId, true)).toMatchObject({ ok: true, cancelAtPeriodEnd: true });
    expect(f.calls).toEqual([true, false, true]);
    expect((await plan()).cancel_at_period_end).toBe(true);
  });

  it("stores what Stripe answers, and changes nothing when Stripe refuses", async () => {
    const { setCancelAtPeriodEnd } = await import("@/lib/pitch/subscription");
    await deliver(signedEvent("checkout.session.completed", session()));
    // Stripe answers "not cancelled" (for whatever reason): the plan must not claim it is.
    expect(await setCancelAtPeriodEnd(admin, fake(() => ({ cancel_at_period_end: false, status: "active" })).client, u.workspaceId, true)).toMatchObject({ ok: true, cancelAtPeriodEnd: false });
    expect((await plan()).cancel_at_period_end).toBe(false);
    const refusing = { update: async () => { throw new Error("permission denied"); } };
    expect(await setCancelAtPeriodEnd(admin, refusing, u.workspaceId, true)).toMatchObject({ ok: false, status: 502 });
    expect((await plan()).cancel_at_period_end).toBe(false);
    // No subscription at all: nothing to change.
    await sql("update public.pitch_plans set source = 'admin' where workspace_id = $1", [u.workspaceId]);
    expect(await setCancelAtPeriodEnd(admin, fake().client, u.workspaceId, true)).toMatchObject({ ok: false, status: 404 });
  });

  it("a second paid subscription for the same workspace never takes over the plan", async () => {
    await deliver(signedEvent("checkout.session.completed", session()));
    snapshots.set("sub_test_2", snap({ id: "sub_test_2" }));
    const r = await deliver(signedEvent("checkout.session.completed", session({ subscription: "sub_test_2" })));
    expect(r).toMatchObject({ outcome: { handled: true, note: "second pitch subscription for this workspace: left for the operator" } });
    expect((await plan()).stripe_subscription_id).toBe("sub_test_1");
    expect(purchases).toHaveLength(1); // no receipt for the second one
    expect(await sql("select 1 from public.orders where workspace_id = $1", [u.workspaceId])).toHaveLength(2); // the payment is on record for the operator
  });
});

describe("a subscription month that has ended without a renewal", () => {
  it("opens no new report", async () => {
    process.env.RANKBYAI_MOCK_PROVIDERS = "1";
    try {
      const deliverMod = await import("@/lib/pitch/deliver");
      await sql(`insert into public.pitch_plans (workspace_id, tier, reports_per_month, status, source, niches, city, brand_name, period_start, period_end, stripe_subscription_id)
        values ($1, 'pitch_10', 10, 'active', 'stripe', array['dentist'], 'Austin, TX', 'Lone Star Growth', now() - interval '32 days', now() - interval '1 day', 'sub_test_1')`, [u.workspaceId]);
      await deliverMod.runPitchPlan(u.workspaceId, 30_000);
      expect(await sql("select 1 from public.pitch_slots where workspace_id = $1", [u.workspaceId])).toEqual([]);
      expect((await deliverMod.addNamedSlot(u.workspaceId, { name: "Northgate Family Dental", city: "Austin" })).ok).toBe(false);
    } finally {
      delete process.env.RANKBYAI_MOCK_PROVIDERS;
    }
  });
});
