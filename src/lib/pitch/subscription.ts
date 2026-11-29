import type Stripe from "stripe";
import type { Db } from "@/lib/db/clients";
import { addMonth, isPitchTier, PITCH_TIERS, rolloverAfter, SLOT_STATUSES_USING, type PitchTier } from "./rules";

/**
 * The pitch plan as a Stripe subscription (slice B). Kept free of framework imports, like
 * lib/checkout and lib/stripe-webhook, so it runs in the webhook handler and in tests with a fake.
 *
 * - The first payment (checkout.session.completed) switches the plan on for the month Stripe bills.
 * - A renewal moves the plan to its next month, carrying the unused reports over once. It arrives as
 *   invoice.paid or customer.subscription.updated when the webhook listens for them, and is otherwise
 *   read from Stripe by the daily cron (`syncDueSubscriptions`). Until a renewal is confirmed, no new
 *   report opens: a month is never delivered without a payment behind it.
 * - Only subscriptions tied to a pitch_plans row are touched: the Stripe account also serves other sites.
 */

export interface SubscriptionSnapshot {
  id: string;
  status: Stripe.Subscription.Status;
  cancelAtPeriodEnd: boolean;
  /** The current billing period (unix seconds), read from the subscription's item at this API version. */
  periodStart: number | null;
  periodEnd: number | null;
  customerId: string | null;
  tier: PitchTier | null;
  app: string | null;
}

export function snapshotOf(s: Stripe.Subscription): SubscriptionSnapshot {
  const item = s.items?.data?.[0];
  const tier = s.metadata?.product_key;
  return {
    id: s.id,
    status: s.status,
    cancelAtPeriodEnd: !!s.cancel_at_period_end,
    periodStart: item?.current_period_start ?? null,
    periodEnd: item?.current_period_end ?? null,
    customerId: typeof s.customer === "string" ? s.customer : (s.customer?.id ?? null),
    tier: isPitchTier(tier) ? tier : null,
    app: s.metadata?.app ?? null,
  };
}

/** Stripe's status, as the plan's: reports are made only while it is active. */
export function planStatusOf(status: Stripe.Subscription.Status): "active" | "past_due" | "canceled" {
  if (status === "active" || status === "trialing") return "active";
  if (status === "canceled" || status === "incomplete_expired") return "canceled";
  return "past_due"; // past_due, unpaid, incomplete, paused: wait for a payment
}

interface PlanRow {
  workspace_id: string;
  reports_per_month: number;
  rollover: number;
  period_start: string;
  period_end: string;
  status: string;
  source: string;
  stripe_subscription_id: string | null;
}


/** The first payment: the plan is on for the month Stripe bills (or, if the subscription could not be read, a month from the payment). */
export async function activateSubscription(admin: Db, input: { workspaceId: string; tier: PitchTier; subscriptionId: string; customerId: string | null; periodStart: Date; periodEnd: Date }): Promise<void> {
  const row = {
    tier: input.tier,
    reports_per_month: PITCH_TIERS[input.tier].reports,
    status: "active",
    source: "stripe",
    stripe_subscription_id: input.subscriptionId,
    stripe_customer_id: input.customerId,
    cancel_at_period_end: false,
    period_start: input.periodStart.toISOString(),
    period_end: input.periodEnd.toISOString(),
    rollover: 0,
    updated_at: new Date().toISOString(),
  };
  const { data: existing } = await admin.from("pitch_plans").select("workspace_id").eq("workspace_id", input.workspaceId).maybeSingle();
  const { error } = existing
    ? await admin.from("pitch_plans").update(row).eq("workspace_id", input.workspaceId)
    : await admin.from("pitch_plans").insert({ workspace_id: input.workspaceId, ...row });
  if (error) throw new Error(`pitch plan activation failed: ${error.message}`);
}

/**
 * The plan's next month, paid for. Idempotent: a period that does not start after the current one
 * changes nothing, and the update applies only while the plan is still on the month it was read in.
 */
export async function renewPeriod(admin: Db, plan: PlanRow, start: Date, end: Date): Promise<boolean> {
  if (start.getTime() <= new Date(plan.period_start).getTime() || end <= start) return false;
  const { count } = await admin.from("pitch_slots").select("id", { count: "exact", head: true })
    .eq("workspace_id", plan.workspace_id).eq("period_start", plan.period_start).in("status", [...SLOT_STATUSES_USING]);
  const rollover = rolloverAfter({ reportsPerMonth: plan.reports_per_month, rollover: plan.rollover, used: count ?? 0 });
  const { data } = await admin.from("pitch_plans").update({ period_start: start.toISOString(), period_end: end.toISOString(), rollover, status: "active", updated_at: new Date().toISOString() })
    .eq("workspace_id", plan.workspace_id).eq("period_start", plan.period_start).select("workspace_id");
  return (data ?? []).length > 0;
}

async function planOfSubscription(admin: Db, subscriptionId: string): Promise<PlanRow | null> {
  const { data } = await admin.from("pitch_plans").select("workspace_id, reports_per_month, rollover, period_start, period_end, status, source, stripe_subscription_id").eq("stripe_subscription_id", subscriptionId).maybeSingle<PlanRow>();
  return data ?? null;
}

/** What Stripe says about a subscription: renew, pause or end the plan tied to it. Returns false when no plan is. */
export async function applySnapshot(admin: Db, snap: SubscriptionSnapshot): Promise<boolean> {
  const plan = await planOfSubscription(admin, snap.id);
  if (!plan) return false;
  const status = planStatusOf(snap.status);
  if (status === "active" && snap.periodStart && snap.periodEnd) await renewPeriod(admin, plan, new Date(snap.periodStart * 1000), new Date(snap.periodEnd * 1000));
  await admin.from("pitch_plans").update({ status, cancel_at_period_end: snap.cancelAtPeriodEnd, updated_at: new Date().toISOString() }).eq("workspace_id", plan.workspace_id);
  return true;
}

/** A paid renewal invoice: the plan moves to the period on the invoice. */
export async function applyRenewalInvoice(admin: Db, input: { subscriptionId: string; periodStart: number; periodEnd: number }): Promise<boolean> {
  const plan = await planOfSubscription(admin, input.subscriptionId);
  if (!plan) return false;
  await renewPeriod(admin, plan, new Date(input.periodStart * 1000), new Date(input.periodEnd * 1000));
  await admin.from("pitch_plans").update({ status: "active", updated_at: new Date().toISOString() }).eq("workspace_id", plan.workspace_id).neq("status", "canceled");
  return true;
}

/**
 * Daily (cron): subscription plans whose month is over are checked with Stripe. When the subscription
 * cannot be read (no permission, network), nothing changes: the plan simply opens no new report.
 */
export async function syncDueSubscriptions(admin: Db, getSubscription: (id: string) => Promise<SubscriptionSnapshot | null>, now = new Date()): Promise<{ checked: number; changed: number; unreadable: number }> {
  const { data } = await admin.from("pitch_plans").select("stripe_subscription_id").eq("source", "stripe").in("status", ["active", "past_due"]).lte("period_end", now.toISOString()).not("stripe_subscription_id", "is", null).limit(100);
  const ids = ((data ?? []) as { stripe_subscription_id: string }[]).map((r) => r.stripe_subscription_id);
  let changed = 0;
  let unreadable = 0;
  for (const id of ids) {
    const snap = await getSubscription(id).catch(() => null);
    if (!snap) {
      unreadable++;
      continue;
    }
    if (await applySnapshot(admin, snap)) changed++;
  }
  return { checked: ids.length, changed, unreadable };
}

/** The month a first payment buys when the subscription itself could not be read: from the payment, one month. */
export function fallbackPeriod(paidAtUnix: number): { start: Date; end: Date } {
  const start = new Date(paidAtUnix * 1000);
  return { start, end: addMonth(start) };
}

/** The one Stripe call cancelling needs (the SDK's `stripe.subscriptions`, or a fake in tests). */
export interface SubscriptionUpdater {
  update(id: string, params: { cancel_at_period_end: boolean }): Promise<{ cancel_at_period_end: boolean; status: Stripe.Subscription.Status }>;
}

export type CancelResult =
  | { ok: true; cancelAtPeriodEnd: boolean; periodEnd: string }
  | { ok: false; status: 404 | 502; error: "no_subscription" | "stripe_error" };

/**
 * Cancel at the end of the paid month (`cancel = true`), or take that back. No idempotency key: the call
 * sets a boolean, and a key reused for cancel → keep → cancel would make Stripe replay its stored answer
 * without cancelling. The flag stored is the one Stripe answers with, never the one asked for.
 */
export async function setCancelAtPeriodEnd(admin: Db, stripe: SubscriptionUpdater, workspaceId: string, cancel: boolean): Promise<CancelResult> {
  const { data: plan } = await admin.from("pitch_plans").select("source, status, stripe_subscription_id, period_end").eq("workspace_id", workspaceId)
    .maybeSingle<{ source: string; status: string; stripe_subscription_id: string | null; period_end: string }>();
  if (!plan || plan.source !== "stripe" || !plan.stripe_subscription_id || plan.status === "canceled") return { ok: false, status: 404, error: "no_subscription" };
  let answer: { cancel_at_period_end: boolean; status: Stripe.Subscription.Status };
  try {
    answer = await stripe.update(plan.stripe_subscription_id, { cancel_at_period_end: cancel });
  } catch {
    return { ok: false, status: 502, error: "stripe_error" };
  }
  await admin.from("pitch_plans").update({ cancel_at_period_end: !!answer.cancel_at_period_end, status: planStatusOf(answer.status), updated_at: new Date().toISOString() }).eq("workspace_id", workspaceId);
  return { ok: true, cancelAtPeriodEnd: !!answer.cancel_at_period_end, periodEnd: plan.period_end };
}

