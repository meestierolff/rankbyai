import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { admin, closePool, createTestUser, deleteTestUsers, resetData, sql, type TestUser } from "./helpers";
import { houseBudgetCheck, logHouseSpend, WORKSPACE_CAP_MESSAGE } from "@/lib/cost-guard";
import { dedupeKey, recordEvent } from "@/lib/events";
import { handleStripeEvent } from "@/lib/stripe-webhook";
import { CHECKOUT_APP } from "@/lib/checkout";
import { createScan, processScan } from "@/lib/scans/engine";
import type Stripe from "stripe";

/**
 * Conversion pass (28 Nov 2026), against the real local database with simulated vendors:
 *  - a scan pack works without lifetime access, on credits only (never on the workspace's own keys);
 *  - one workspace cannot use up the day's included-scan capacity for everyone;
 *  - every funnel event is recorded once per action, and the funnel view counts it per day and source.
 */
let u: TestUser;
let businessId: string;

beforeAll(async () => {
  process.env.RANKBYAI_MOCK_PROVIDERS = "1";
  delete process.env.VERCEL;
  await resetData();
  u = await createTestUser("packbuyer");
});
beforeEach(async () => {
  await resetData();
  const { data, error } = await admin.from("businesses").insert({
    workspace_id: u.workspaceId, name: "Northgate Family Dental", city: "Austin", region: "Texas", country: "US",
    lat: 30.3172, lng: -97.7231, cid: "mock-cid-target", primary_category: "Dentist",
  }).select("id").single();
  if (error) throw error;
  businessId = data.id;
});
afterAll(async () => {
  delete process.env.RANKBYAI_MOCK_PROVIDERS;
  await resetData();
  await deleteTestUsers();
  await closePool();
});

const scan = (funding: "byok" | "credits") => ({
  workspaceId: u.workspaceId, plan: "locked" as const, businessId, keyword: "dentist", radiusMiles: 10, funding, confirm: true,
  spec: { kind: "ai" as const, grid: 3 as const, engines: ["openai" as const, "perplexity" as const, "gemini" as const] },
});

describe("a scan pack without lifetime access", () => {
  it("runs a scan on credits, and never on the workspace's own keys", async () => {
    await sql("insert into public.credit_ledger (workspace_id, delta, reason) values ($1, 25, 'pack_purchase')", [u.workspaceId]);
    expect(await createScan(scan("byok"))).toMatchObject({ ok: false, status: 403, error: "lifetime_required" });
    const r = await createScan(scan("credits"));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    await processScan(r.scanId);
    const [row] = await sql<{ status: string; credits_used: number; funding: string }>("select status, credits_used, funding from public.scans where id = $1", [r.scanId]);
    expect(row).toEqual({ status: "done", credits_used: 1, funding: "credits" });
    // The spend is logged against this workspace (the per-workspace daily cap reads it).
    const [spend] = await sql<{ n: number }>("select count(*)::int as n from public.spend_log where workspace_id = $1 and scan_id = $2", [u.workspaceId, r.scanId]);
    expect(spend.n).toBeGreaterThan(0);
  });

  it("without credits, nothing runs", async () => {
    expect(await createScan(scan("credits"))).toMatchObject({ ok: false, error: "insufficient_credits" });
  });
});

describe("included-scan capacity per workspace and per day", () => {
  it("stops one workspace at its own cap while others still have room", async () => {
    const other = await createTestUser("otherbuyer");
    await logHouseSpend("credits", null, { openai: 7.9 }, { workspaceId: u.workspaceId, ref: "test" });
    expect(await houseBudgetCheck("credits", 0.2, u.workspaceId)).toEqual({ ok: false, message: WORKSPACE_CAP_MESSAGE });
    expect(await houseBudgetCheck("credits", 0.2, other.workspaceId)).toEqual({ ok: true });
    // A scan that would pass the cap is refused before anything is created or charged.
    await sql("insert into public.credit_ledger (workspace_id, delta, reason) values ($1, 25, 'pack_purchase')", [u.workspaceId]);
    expect(await createScan(scan("credits"))).toMatchObject({ ok: false, status: 429, error: "daily_cap", message: WORKSPACE_CAP_MESSAGE });
    expect((await sql<{ n: number }>("select count(*)::int as n from public.scans"))[0].n).toBe(0);
    expect((await sql<{ n: number }>("select coalesce(sum(delta), 0)::int as n from public.credit_ledger where workspace_id = $1", [u.workspaceId]))[0].n).toBe(25);
  });

  it("the house cap still covers all workspaces together", async () => {
    await logHouseSpend("credits", null, { openai: 39.9 }, { workspaceId: null });
    expect((await houseBudgetCheck("credits", 0.2, u.workspaceId)).ok).toBe(false);
  });
});

describe("funnel events", () => {
  it("records an action once, however often it is reported", async () => {
    const results = await Promise.all([1, 2, 3].map(() => recordEvent("checkout_started", { key: "cs_test_1", workspaceId: u.workspaceId, plan: "pack_25", amountCents: 1900 })));
    expect(results.filter(Boolean)).toHaveLength(1);
    const rows = await sql<{ name: string; plan: string; amount_cents: number }>("select name, plan, amount_cents from public.funnel_events");
    expect(rows).toEqual([{ name: "checkout_started", plan: "pack_25", amount_cents: 1900 }]);
  });

  it("a workspace's first finished scan is recorded once, later scans are not", async () => {
    await sql("update public.workspaces set plan = 'lifetime', lifetime_seat = 1 where id = $1", [u.workspaceId]);
    await sql("insert into public.credit_ledger (workspace_id, delta, reason) values ($1, 5, 'owner_grant')", [u.workspaceId]);
    for (let i = 0; i < 2; i++) {
      const r = await createScan({ ...scan("credits"), plan: "lifetime" });
      if (!r.ok) throw new Error(r.message);
      await processScan(r.scanId);
    }
    const rows = await sql<{ name: string; dedupe_key: string }>("select name, dedupe_key from public.funnel_events");
    expect(rows).toEqual([{ name: "first_scan_completed", dedupe_key: dedupeKey("first_scan_completed", u.workspaceId) }]);
  });

  it("a purchase is recorded once with its plan and amount, also when Stripe sends the event twice", async () => {
    const session = {
      id: "cs_test_pack", object: "checkout.session", payment_status: "paid", amount_subtotal: 1900, total_details: { amount_tax: 0 }, currency: "usd",
      payment_intent: "pi_test_pack", customer: "cus_test", customer_details: { email: u.email },
      metadata: { app: CHECKOUT_APP, workspace_id: u.workspaceId, user_id: u.id, product_key: "pack_25", credits: "25" },
    };
    const event = { id: "evt_1", type: "checkout.session.completed", livemode: false, data: { object: session } } as unknown as Stripe.Event;
    const onPurchase = async (p: { orderId: string; workspaceId: string; productKey: string; amountCents: number }) => {
      await recordEvent("purchase_completed", { key: p.orderId, workspaceId: p.workspaceId, plan: p.productKey, amountCents: p.amountCents });
    };
    await handleStripeEvent(event, { admin, onPurchase });
    await handleStripeEvent({ ...event, id: "evt_2" } as Stripe.Event, { admin, onPurchase });
    const rows = await sql<{ name: string; plan: string; amount_cents: number }>("select name, plan, amount_cents from public.funnel_events");
    expect(rows).toEqual([{ name: "purchase_completed", plan: "pack_25", amount_cents: 1900 }]);
    // The pack was fulfilled on a workspace without lifetime access.
    expect((await sql<{ n: number }>("select coalesce(sum(delta), 0)::int as n from public.credit_ledger where workspace_id = $1", [u.workspaceId]))[0].n).toBe(25);
  });

  it("the funnel view counts per day and campaign source", async () => {
    await recordEvent("free_check_started", { key: "fc1", attribution: { utm_source: "x" } });
    await recordEvent("free_check_started", { key: "fc2", attribution: { utm_source: "x" } });
    await recordEvent("free_check_started", { key: "fc3" });
    await recordEvent("free_check_completed", { key: "fc1", attribution: { utm_source: "x" } });
    await recordEvent("purchase_completed", { key: "o1", plan: "pack_25", amountCents: 1900, attribution: { utm_source: "x" } });
    const rows = await sql<{ utm_source: string; free_check_started: string; free_check_completed: string; purchase_completed: string; revenue_cents: string }>(
      "select utm_source, free_check_started, free_check_completed, purchase_completed, revenue_cents from public.funnel_daily order by utm_source",
    );
    expect(rows.map((r) => ({ ...r, free_check_started: Number(r.free_check_started), free_check_completed: Number(r.free_check_completed), purchase_completed: Number(r.purchase_completed), revenue_cents: Number(r.revenue_cents) }))).toEqual([
      { utm_source: "(none)", free_check_started: 1, free_check_completed: 0, purchase_completed: 0, revenue_cents: 0 },
      { utm_source: "x", free_check_started: 2, free_check_completed: 1, purchase_completed: 1, revenue_cents: 1900 },
    ]);
  });
});
