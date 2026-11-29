import type Stripe from "stripe";
import type { Db } from "@/lib/db/clients";
import { CHECKOUT_APP } from "@/lib/checkout";
import { isPitchTier, type PitchTier } from "@/lib/pitch/rules";
import { activateSubscription, applyRenewalInvoice, applySnapshot, fallbackPeriod, snapshotOf, type SubscriptionSnapshot } from "@/lib/pitch/subscription";
import { PACKS, type PackKey } from "@/lib/pricing-constants";

/**
 * Stripe event handling. Every branch is replay-safe: the database functions it calls
 * are idempotent per checkout session / payment intent, so a duplicate or re-delivered
 * event changes nothing. Access is granted ONLY here, never from the success URL.
 */
export interface WebhookDeps {
  admin: Db;
  onPurchase?: (p: { orderId: string; workspaceId: string; email: string | null; productKey: string; amountCents: number; seat: number | null }) => Promise<void> | void;
  onRefund?: (p: { workspaceId: string; productKey: string; amountCents: number }) => Promise<void> | void;
  /** Reads a subscription (the pitch plan's billing period). Optional: without it, the first month runs from the payment. */
  getSubscription?: (id: string) => Promise<SubscriptionSnapshot | null>;
}

export interface WebhookOutcome {
  handled: boolean;
  note: string;
  ladderChanged?: boolean;
}

const idOf = (v: string | { id: string } | null | undefined): string | null => (typeof v === "string" ? v : (v?.id ?? null));

async function fulfil(session: Stripe.Checkout.Session, deps: WebhookDeps): Promise<WebhookOutcome> {
  if (session.payment_status !== "paid") return { handled: false, note: "session not paid yet" };
  const md = session.metadata ?? {};
  // Another product in the same Stripe account may use the same metadata names. Only our own marker counts.
  if (md.app !== CHECKOUT_APP) return { handled: false, note: "not a RankbyAI checkout" };
  const workspaceId = md.workspace_id;
  const userId = md.user_id;
  const productKey = md.product_key;
  if (!workspaceId || !userId || !productKey) return { handled: false, note: "missing metadata" };

  const email = session.customer_details?.email ?? session.customer_email ?? null;
  const amount = session.amount_subtotal ?? 0;
  const tax = session.total_details?.amount_tax ?? 0;
  const common = {
    p_session_id: session.id,
    p_payment_intent_id: idOf(session.payment_intent),
    p_workspace_id: workspaceId,
    p_user_id: userId,
    p_email: email,
    p_amount_cents: amount,
    p_tax_cents: tax,
    p_currency: session.currency ?? "usd",
    p_customer_id: idOf(session.customer),
  };

  if (productKey === "lifetime") {
    const { data, error } = await deps.admin.rpc("assign_ladder_seat", { ...common, p_hold_id: md.hold_id ?? null });
    if (error) throw new Error(`assign_ladder_seat failed: ${error.message}`);
    const res = data as { order_id: string; seat: number; replayed: boolean };
    if (!res.replayed) await deps.onPurchase?.({ orderId: res.order_id, workspaceId, email, productKey, amountCents: amount, seat: res.seat });
    return { handled: true, note: res.replayed ? "replay: order already exists" : `lifetime seat ${res.seat}`, ladderChanged: !res.replayed };
  }

  if (productKey in PACKS) {
    const pack = PACKS[productKey as PackKey];
    const { data, error } = await deps.admin.rpc("fulfill_pack_order", {
      ...common,
      p_product_key: productKey,
      p_credits: pack.credits,
    });
    if (error) throw new Error(`fulfill_pack_order failed: ${error.message}`);
    const res = data as { order_id: string; replayed: boolean };
    if (!res.replayed) await deps.onPurchase?.({ orderId: res.order_id, workspaceId, email, productKey, amountCents: amount, seat: null });
    return { handled: true, note: res.replayed ? "replay: order already exists" : `${pack.credits} credits granted` };
  }
  if (isPitchTier(productKey)) return fulfilPitch(session, deps, { workspaceId, userId, email, amount, tax, tier: productKey });
  return { handled: false, note: `unknown product_key ${productKey}` };
}

/**
 * The pitch plan's first payment (a subscription checkout). One order per checkout session (the
 * unique session id makes a re-delivered event a no-op), then the plan is switched on for the month
 * Stripe bills. Never touches the lifetime ladder, a seat, or the sold counter.
 */
async function fulfilPitch(session: Stripe.Checkout.Session, deps: WebhookDeps, p: { workspaceId: string; userId: string; email: string | null; amount: number; tax: number; tier: PitchTier }): Promise<WebhookOutcome> {
  const subscriptionId = idOf(session.subscription);
  if (session.mode !== "subscription" || !subscriptionId) return { handled: false, note: "pitch plan checkout without a subscription" };
  const customerId = idOf(session.customer);
  const { data: order, error } = await deps.admin.from("orders").insert({
    workspace_id: p.workspaceId, user_id: p.userId, email: p.email, product_key: p.tier, amount_cents: p.amount, tax_cents: p.tax,
    currency: session.currency ?? "usd", stripe_checkout_session_id: session.id, stripe_subscription_id: subscriptionId, status: "paid",
  }).select("id").single<{ id: string }>();
  const replayed = !!error && (error.code === "23505" || /duplicate|unique/i.test(error.message));
  if (error && !replayed) throw new Error(`pitch order insert failed: ${error.message}`);

  // The month Stripe bills; if the subscription cannot be read, a month from the payment.
  const snap = await deps.getSubscription?.(subscriptionId).catch(() => null);
  const period = snap?.periodStart && snap.periodEnd ? { start: new Date(snap.periodStart * 1000), end: new Date(snap.periodEnd * 1000) } : fallbackPeriod(session.created);
  // Switched on unless this subscription already runs the plan: a delivery that stored the order and
  // then failed is processed again (claimEvent), and must still switch the plan on.
  const { data: current } = await deps.admin.from("pitch_plans").select("stripe_subscription_id, source, status").eq("workspace_id", p.workspaceId).maybeSingle<{ stripe_subscription_id: string | null; source: string; status: string }>();
  // Two checkouts paid for one workspace: the plan keeps the subscription it runs on, and the second one
  // is left for the operator (listed on /admin), never silently taking over and orphaning the first.
  // No receipt or purchase event for it: the operator refunds and cancels it.
  if (current?.source === "stripe" && current.stripe_subscription_id && current.stripe_subscription_id !== subscriptionId && current.status !== "canceled") {
    return { handled: true, note: "second pitch subscription for this workspace: left for the operator" };
  }
  if (current?.stripe_subscription_id !== subscriptionId) {
    await activateSubscription(deps.admin, { workspaceId: p.workspaceId, tier: p.tier, subscriptionId, customerId, periodStart: period.start, periodEnd: period.end });
    if (customerId) await deps.admin.from("workspaces").update({ stripe_customer_id: customerId }).eq("id", p.workspaceId).is("stripe_customer_id", null);
  }
  if (!replayed) await deps.onPurchase?.({ orderId: order!.id, workspaceId: p.workspaceId, email: p.email, productKey: p.tier, amountCents: p.amount, seat: null });
  return { handled: true, note: replayed ? "replay: order already exists" : `${p.tier} plan on until ${period.end.toISOString().slice(0, 10)}` };
}

/**
 * A test-mode payment must never become a real sale: it would raise the public sold counter and
 * freeze the price ladder. The production deployment fulfils live payments only; every other
 * environment (preview, local) fulfils test payments only.
 */
export const stripeModeAllowed = (livemode: boolean, vercelEnv: string | undefined): boolean => livemode === (vercelEnv === "production");

/** Can this deployment open a checkout with this key? Production needs a live key, everything else a test key. */
export const stripeKeyAllowed = (secretKey: string, vercelEnv: string | undefined): boolean =>
  vercelEnv === "production" ? !/^(sk|rk)_test_/.test(secretKey) : /^(sk|rk)_test_/.test(secretKey);

export async function handleStripeEvent(event: Stripe.Event, deps: WebhookDeps): Promise<WebhookOutcome> {
  switch (event.type) {
    case "checkout.session.completed":
    case "checkout.session.async_payment_succeeded":
      return fulfil(event.data.object as Stripe.Checkout.Session, deps);

    case "checkout.session.expired":
    case "checkout.session.async_payment_failed": {
      const session = event.data.object as Stripe.Checkout.Session;
      const { data, error } = await deps.admin.rpc("ladder_release_hold", { p_session_id: session.id });
      if (error) throw new Error(`ladder_release_hold failed: ${error.message}`);
      return { handled: true, note: `released ${data ?? 0} hold(s)`, ladderChanged: (data ?? 0) > 0 };
    }

    case "charge.refunded": {
      const charge = event.data.object as Stripe.Charge;
      const pi = idOf(charge.payment_intent);
      if (!pi) return { handled: false, note: "charge without payment_intent" };
      const { data, error } = await deps.admin.rpc("apply_refund", {
        p_payment_intent_id: pi,
        p_charge_id: charge.id,
        p_full: charge.refunded === true,
      });
      if (error) throw new Error(`apply_refund failed: ${error.message}`);
      const res = data as { ok: boolean; error?: string; replayed?: boolean; partial?: boolean; workspace_id?: string; product_key?: string; amount_cents?: number };
      if (!res.ok) return { handled: false, note: res.error ?? "refund not applied" };
      if (!res.replayed && !res.partial && res.workspace_id) {
        await deps.onRefund?.({ workspaceId: res.workspace_id, productKey: res.product_key ?? "", amountCents: res.amount_cents ?? 0 });
      }
      // A refunded lifetime seat still counts on the ladder, so the price does not move.
      return { handled: true, note: res.replayed ? "replay: already refunded" : res.partial ? "partial refund logged" : "refund applied" };
    }

    // Pitch plan renewals and cancellations. Each acts only on a subscription tied to a pitch_plans
    // row; the account's other subscriptions (other sites) are acknowledged and left alone.
    case "invoice.paid": {
      const invoice = event.data.object as Stripe.Invoice;
      const subscriptionId = idOf(invoice.parent?.subscription_details?.subscription);
      const period = invoice.lines?.data?.[0]?.period;
      // Only a new billing month counts: the first invoice is the checkout, and an update (proration)
      // carries a part-month period that must not start a new month of reports.
      if (!subscriptionId || !period || invoice.billing_reason !== "subscription_cycle") return { handled: false, note: "not a renewal" };
      const applied = await applyRenewalInvoice(deps.admin, { subscriptionId, periodStart: period.start, periodEnd: period.end });
      return { handled: applied, note: applied ? "pitch plan renewed" : "no pitch plan for this subscription" };
    }

    case "customer.subscription.updated":
    case "customer.subscription.deleted": {
      const applied = await applySnapshot(deps.admin, snapshotOf(event.data.object as Stripe.Subscription));
      return { handled: applied, note: applied ? `pitch plan synced (${(event.data.object as Stripe.Subscription).status})` : "no pitch plan for this subscription" };
    }

    default:
      return { handled: false, note: `ignored ${event.type}` };
  }
}

/**
 * Event de-duplication on stripe_events.id. Returns "skip" for an event that was already
 * fully processed; a half-processed event (crash mid-way) is processed again, which is safe.
 */
export async function claimEvent(admin: Db, event: { id: string; type: string }): Promise<"process" | "skip"> {
  const { error } = await admin.from("stripe_events").insert({ id: event.id, type: event.type });
  if (!error) return "process";
  const { data } = await admin.from("stripe_events").select("processed_at").eq("id", event.id).maybeSingle();
  return data?.processed_at ? "skip" : "process";
}

export async function markEventProcessed(admin: Db, eventId: string): Promise<void> {
  await admin.from("stripe_events").update({ processed_at: new Date().toISOString() }).eq("id", eventId);
}
