import type { Metadata } from "next";
import { Suspense } from "react";
import { AppShell, ShellSkeleton } from "@/components/app/app-shell";
import { PageHeader, Panel, StatTile, StatusChip, fmtDateTime, fmtUsd } from "@/components/app/ui";
import { requireAdmin } from "@/lib/auth";
import { ConciergeForm } from "./concierge-form";
import { AdminPitchForm } from "@/components/app/pitch-client";
import { costEnv } from "@/lib/env";
import { fmtPrice } from "@/lib/ladder";
import { fetchOfferFresh } from "@/lib/offer";
import { dbAdmin } from "@/lib/db/clients";

export const metadata: Metadata = { title: "Admin", robots: { index: false, follow: false } };
export const instant = false;

export default function AdminPage() {
  return (
    <Suspense fallback={<ShellSkeleton />}>
      <Admin />
    </Suspense>
  );
}

const hoursAgoIso = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();

/** Operator view (ADMIN_USER_IDS only): house spend, failures, ladder, orders, refunds. */
async function Admin() {
  const ctx = await requireAdmin();
  const admin = dbAdmin();
  const env = costEnv.get();
  const since = hoursAgoIso(24);
  const funnelSince = hoursAgoIso(30 * 24).slice(0, 10);
  const [{ data: spendRows }, offer, { data: orders }, { data: failed }, { count: freeToday }, { count: queued }, { data: funnelRows }] = await Promise.all([
    admin.rpc("house_spend"),
    fetchOfferFresh(),
    admin.from("orders").select("id, email, product_key, amount_cents, tax_cents, status, ladder_seat, created_at").order("created_at", { ascending: false }).limit(50),
    admin.from("scans").select("id, kind, funding, status, error, created_at").in("status", ["failed", "partial"]).gte("created_at", since).order("created_at", { ascending: false }).limit(25),
    admin.from("free_checks").select("id", { count: "exact", head: true }).gte("created_at", since),
    admin.from("free_checks").select("id", { count: "exact", head: true }).eq("status", "queued_tomorrow"),
    admin.from("funnel_daily").select("*").gte("day", funnelSince).order("day", { ascending: false }).limit(400),
  ]);
  // A pitch subscription paid for a workspace that already runs on another one (lib/stripe-webhook):
  // nothing delivers for it, so it is listed here to cancel and refund in Stripe.
  const [{ data: pitchOrders }, { data: pitchPlans }] = await Promise.all([
    admin.from("orders").select("id, workspace_id, email, product_key, stripe_subscription_id, created_at").in("product_key", ["pitch_10", "pitch_30"]).not("stripe_subscription_id", "is", null).limit(500),
    admin.from("pitch_plans").select("workspace_id, stripe_subscription_id"),
  ]);
  const planSub = new Map(((pitchPlans ?? []) as { workspace_id: string; stripe_subscription_id: string | null }[]).map((p) => [p.workspace_id, p.stripe_subscription_id]));
  const subOrders = (pitchOrders ?? []) as { id: string; workspace_id: string; email: string | null; product_key: string; stripe_subscription_id: string; created_at: string }[];
  // Paid after the subscription the plan runs on (an earlier, ended subscription is not an orphan).
  const orphans = subOrders.filter((o) => {
    const current = planSub.get(o.workspace_id);
    if (!current) return true;
    if (o.stripe_subscription_id === current) return false;
    const currentOrder = subOrders.find((x) => x.workspace_id === o.workspace_id && x.stripe_subscription_id === current);
    return !currentOrder || o.created_at > currentOrder.created_at;
  });
  const funnel = (funnelRows ?? []) as FunnelRow[];
  const spend = (spendRows ?? []) as { funding: string; provider: string; usd: number }[];
  const total = (f: string) => spend.filter((r) => r.funding === f).reduce((s, r) => s + Number(r.usd), 0);
  const list = (orders ?? []) as { id: string; email: string | null; product_key: string; amount_cents: number; tax_cents: number; status: string; ladder_seat: number | null; created_at: string }[];
  const paid = list.filter((o) => o.status === "paid");
  const refunded = list.filter((o) => o.status !== "paid");
  const gross = paid.reduce((s, o) => s + o.amount_cents, 0) / 100;

  return (
    <AppShell ctx={ctx}>
      <PageHeader title="Admin" description="House-key spend, failures, the ladder and orders. BYOK scans are the customers' own spend and are not shown here." />
      <div className="grid grid-cols-[repeat(auto-fit,minmax(200px,1fr))] gap-4">
        <StatTile label="House spend today: included scans" value={fmtUsd(total("credits"), 3)} hint={`Daily cap ${fmtUsd(env.COST_DAILY_HOUSE_CAP_USD)}`} tone={total("credits") > env.COST_DAILY_HOUSE_CAP_USD * 0.8 ? "warn" : undefined} />
        <StatTile label="House spend today: free checks" value={fmtUsd(total("free"), 3)} hint={`Daily cap ${fmtUsd(env.COST_DAILY_FREE_CAP_USD)} · ${freeToday ?? 0} checks in 24 h · ${queued ?? 0} queued`} tone={total("free") > env.COST_DAILY_FREE_CAP_USD * 0.8 ? "warn" : undefined} />
        <StatTile label="Ladder" value={offer.available ? fmtPrice(offer.offer.currentPriceUsd) : "—"} hint={offer.available ? `${offer.paidTotal} paid · ${offer.offer.soldTotal - offer.paidTotal} in checkout · ${offer.offer.seatsLeftAtCurrentPrice} left at this price` : "Offer unavailable"} />
        <StatTile label="Gross, last 50 orders" value={fmtUsd(gross)} hint={`${paid.length} paid · ${refunded.length} refunded`} />
      </div>

      <div role="note" className="mt-6 rounded-xl border border-border-strong bg-surface-2 px-4 py-3 text-[14px] leading-normal text-muted-foreground">
        Refunds reduce hackathon profit, and Stripe keeps its fee on a refunded payment. A refunded lifetime seat still counts on the ladder.
      </div>

      <div className="mt-6 grid grid-cols-1 gap-6 xl:grid-cols-2">
        <Panel title="House spend today by provider">
          {spend.length === 0 ? <p className="m-0 text-[15px] text-muted-foreground">No house-key spend today.</p> : (
            <ul className="m-0 flex list-none flex-col p-0">
              {spend.map((r) => (
                <li key={r.funding + r.provider} className="flex justify-between border-b border-line py-2 text-[14px] last:border-b-0">
                  <span>{r.provider} <span className="text-dim">· {r.funding}</span></span>
                  <span className="font-mono">{fmtUsd(Number(r.usd), 4)}</span>
                </li>
              ))}
            </ul>
          )}
        </Panel>
        <Panel title="Failed or partial scans, last 24 hours">
          {(failed ?? []).length === 0 ? <p className="m-0 text-[15px] text-muted-foreground">None.</p> : (
            <ul className="m-0 flex list-none flex-col p-0">
              {(failed ?? []).map((s) => (
                <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 border-b border-line py-2 text-[14px] last:border-b-0">
                  <span className="flex min-w-0 flex-col"><span>{s.kind} · {s.funding} · {fmtDateTime(s.created_at)}</span><span className="truncate text-[13px] text-dim">{s.error ?? "partial result"}</span></span>
                  <StatusChip tone={s.status === "failed" ? "bad" : "warn"}>{s.status}</StatusChip>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>

      <Panel title="Funnel, last 30 days (per day and utm_source)" className="mt-6">
        <FunnelTable rows={funnel} />
        <p className="mt-3 mb-0 text-[13px] leading-normal text-dim">
          One row per action from funnel_events (unique per action, written by the server). utm_source is the first-touch campaign: visitors in the EU and UK are counted under (none) unless they accepted analytics. SQL: <code className="font-mono">select * from funnel_daily order by day desc</code>.
        </p>
      </Panel>

      <Panel title="Concierge: brand a report for a prospect" className="mt-6">
        <p className="mt-0 mb-4 text-[14px] leading-normal text-muted-foreground">
          Run the report on your own account first (Prospects, named mode, 10-mile area by default), then paste its link here. You get a new link with the agency&apos;s name, colour, website and logo and no RankbyAI marks, plus its pitch image, to attach to a DM. The original link and your workspace branding do not change.
        </p>
        <ConciergeForm />
      </Panel>

      <Panel title="Pitch plan: switch on for an agency" className="mt-6">
        <p className="mt-0 mb-4 text-[14px] leading-normal text-muted-foreground">
          Until subscriptions are on sale, a plan is switched on here by the owner&apos;s sign-in email. The month starts now; the agency finishes the setup under Pitch plan. Reports run on our keys under the plan&apos;s own daily cap (COST_DAILY_PLAN_CAP_USD), each held to $0.75.
        </p>
        <AdminPitchForm />
      </Panel>

      {orphans.length ? (
        <Panel title="Pitch subscriptions not tied to a plan" className="mt-6">
          <p className="mt-0 mb-3 text-[14px] text-muted-foreground">Paid for a workspace that already runs on another subscription. Nothing is delivered for these: cancel and refund each one in the Stripe dashboard.</p>
          <ul className="m-0 flex list-none flex-col gap-1 p-0 text-[14px]">
            {orphans.map((o) => <li key={o.id}><span className="font-mono">{o.stripe_subscription_id}</span> · {o.product_key} · {o.email ?? "no email"} · {o.created_at.slice(0, 10)}</li>)}
          </ul>
        </Panel>
      ) : null}

      <Panel title="Orders" className="mt-6">
        {list.length === 0 ? <p className="m-0 text-[15px] text-muted-foreground">No orders yet.</p> : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] border-collapse text-left text-[14px]">
              <thead><tr className="text-[12px] text-dim uppercase">{["When", "Product", "Seat", "Amount", "Tax", "Buyer", "Status"].map((h) => <th key={h} scope="col" className="py-2 pr-4 font-medium">{h}</th>)}</tr></thead>
              <tbody>
                {list.map((o) => (
                  <tr key={o.id} className="border-t border-line">
                    <td className="py-2 pr-4">{fmtDateTime(o.created_at)}</td>
                    <td className="py-2 pr-4">{o.product_key}</td>
                    <td className="py-2 pr-4 font-mono">{o.ladder_seat ? `#${o.ladder_seat}` : "—"}</td>
                    <td className="py-2 pr-4 font-mono">{fmtUsd(o.amount_cents / 100)}</td>
                    <td className="py-2 pr-4 font-mono">{fmtUsd(o.tax_cents / 100)}</td>
                    <td className="max-w-[220px] truncate py-2 pr-4 text-muted-foreground">{o.email ?? "—"}</td>
                    <td className="py-2"><StatusChip tone={o.status === "paid" ? "good" : "warn"}>{o.status.replace("_", " ")}</StatusChip></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
    </AppShell>
  );
}

type FunnelRow = {
  day: string; utm_source: string; free_check_started: number; free_check_completed: number; signup_completed: number; keys_connected: number;
  first_scan_completed: number; report_shared: number; checkout_started: number; purchase_completed: number; revenue_cents: number;
};
const FUNNEL_COLS: { key: keyof FunnelRow; label: string }[] = [
  { key: "free_check_started", label: "Check started" }, { key: "free_check_completed", label: "Check done" }, { key: "signup_completed", label: "Signup" },
  { key: "keys_connected", label: "Keys" }, { key: "first_scan_completed", label: "First scan" }, { key: "report_shared", label: "Shared" },
  { key: "checkout_started", label: "Checkout" }, { key: "purchase_completed", label: "Purchase" },
];

function FunnelTable({ rows }: { rows: FunnelRow[] }) {
  if (!rows.length) return <p className="m-0 text-[15px] text-muted-foreground">No funnel events in the last 30 days.</p>;
  const total = (k: keyof FunnelRow) => rows.reduce((s, r) => s + Number(r[k] ?? 0), 0);
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[880px] border-collapse text-left text-[13.5px]">
        <thead>
          <tr className="text-[12px] text-dim uppercase">
            <th scope="col" className="py-2 pr-3 font-medium">Day</th>
            <th scope="col" className="py-2 pr-3 font-medium">utm_source</th>
            {FUNNEL_COLS.map((c) => <th key={c.key} scope="col" className="py-2 pr-3 text-right font-medium">{c.label}</th>)}
            <th scope="col" className="py-2 text-right font-medium">Revenue</th>
          </tr>
        </thead>
        <tbody>
          <tr className="border-t border-line font-medium">
            <td className="py-2 pr-3" colSpan={2}>All</td>
            {FUNNEL_COLS.map((c) => <td key={c.key} className="py-2 pr-3 text-right font-mono">{total(c.key)}</td>)}
            <td className="py-2 text-right font-mono">{fmtUsd(total("revenue_cents") / 100)}</td>
          </tr>
          {rows.map((r) => (
            <tr key={`${r.day}-${r.utm_source}`} className="border-t border-line">
              <td className="py-2 pr-3 font-mono">{String(r.day).slice(0, 10)}</td>
              <td className="max-w-[180px] truncate py-2 pr-3 text-muted-foreground">{r.utm_source}</td>
              {FUNNEL_COLS.map((c) => <td key={c.key} className="py-2 pr-3 text-right font-mono">{Number(r[c.key] ?? 0)}</td>)}
              <td className="py-2 text-right font-mono">{fmtUsd(Number(r.revenue_cents ?? 0) / 100)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
