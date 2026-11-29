import type { Metadata } from "next";
import { after } from "next/server";
import { LocalTime } from "@/components/app/local-time";
import { AdminPitchForm, CancelPlanButton, NamedReportForm, PitchSetupForm, SubscribeButtons, TeaserToggle } from "@/components/app/pitch-client";
import { PitchPanel } from "@/components/app/pitch-panel";
import { Note, PageHeader, Panel, StatTile, StatusChip } from "@/components/app/ui";
import { requireSession } from "@/lib/auth";
import { pitchPlanOpen } from "@/lib/availability";
import { dbAdmin } from "@/lib/db/clients";
import { chainPitchRun, getPitchPlan, monthView, periodSlots, planIsIdle, runPitchPlan, setupComplete, type PitchSlotRow } from "@/lib/pitch/deliver";
import { PITCH_TIERS } from "@/lib/pitch/rules";
import { SUPPORT_EMAIL } from "@/lib/copy";
import type { BatchRow } from "@/lib/prospects/batch";

export const metadata: Metadata = { title: "Pitch plan" };

const STATUS: Record<PitchSlotRow["status"], { tone: "good" | "warn" | "bad" | "idle"; label: string }> = {
  queued: { tone: "idle", label: "queued" },
  screening: { tone: "warn", label: "finding a business" },
  building: { tone: "warn", label: "building the report" },
  delivered: { tone: "good", label: "ready" },
  unfilled: { tone: "idle", label: "not filled" },
  failed: { tone: "bad", label: "did not complete" },
};

/**
 * Reports delivered before this month (or all of them once the plan has ended): the links keep working
 * and keep the agency's brand, so the list and the teasers stay here too.
 */
type EarlierRow = Pick<PitchSlotRow, "id" | "business" | "named" | "niche" | "gap" | "report_slug" | "batch_id" | "delivered_at" | "created_at">;

async function loadEarlier(workspaceId: string, before: string | null): Promise<{ rows: EarlierRow[]; businessOf: Map<string, string | null>; before: string | null }> {
  let q = dbAdmin().from("pitch_slots").select("id, business, named, niche, gap, report_slug, batch_id, delivered_at, created_at").eq("workspace_id", workspaceId).eq("status", "delivered").order("delivered_at", { ascending: false }).limit(60);
  if (before) q = q.lt("period_start", before);
  const { data } = await q;
  const rows = (data ?? []) as EarlierRow[];
  const ids = rows.map((r) => r.batch_id).filter((x): x is string => !!x);
  const { data: batches } = ids.length ? await dbAdmin().from("prospect_batches").select("id, rows").eq("workspace_id", workspaceId).in("id", ids) : { data: [] };
  const businessOf = new Map(((batches ?? []) as { id: string; rows: BatchRow[] }[]).map((b) => [b.id, b.rows?.[0]?.business_id ?? null]));
  return { rows, businessOf, before };
}

function EarlierReports({ rows, businessOf, before }: { rows: EarlierRow[]; businessOf: Map<string, string | null>; before: string | null }) {
  if (!rows.length) return null;
  return (
    <Panel title={before ? `Earlier reports (${rows.length})` : `Your reports (${rows.length})`}>
      <ul className="m-0 flex list-none flex-col gap-3 p-0">
        {rows.map((s) => {
          const businessId = s.batch_id ? businessOf.get(s.batch_id) : null;
          return (
            <li key={s.id} className="flex flex-col gap-2 rounded-xl border border-border bg-inset p-4">
              <span className="text-[15px] font-semibold">{s.business?.name ?? s.named?.name ?? s.niche}</span>
              {s.gap?.verdict ? <span className="text-[14px] text-muted-foreground">{s.gap.verdict.summary}</span> : null}
              <span className="text-[14px]"><a href={`/r/${s.report_slug}`} target="_blank" rel="noreferrer" className="text-fg underline underline-offset-[3px]">Open the report</a> · ready <LocalTime iso={s.delivered_at ?? s.created_at} mode="date" /></span>
              {s.batch_id && businessId ? <TeaserToggle batchId={s.batch_id} businessId={businessId} /> : null}
            </li>
          );
        })}
      </ul>
    </Panel>
  );
}

export default async function Page() {
  const ctx = await requireSession("/app/pitch");
  // The plan and its slots are read for the session's own workspace only.
  const plan = await getPitchPlan(ctx.workspace.id);

  if (!plan || plan.status === "canceled") {
    const forSale = pitchPlanOpen();
    return (
      <>
        <PageHeader title="Pitch plan" description="Ready-to-send prospect reports every month, under your agency's brand." />
        <div className="flex flex-col gap-6">
          <Panel title="How it works">
            <ul className="m-0 flex flex-col gap-2 pl-5 text-[15px] leading-normal text-muted-foreground">
              <li>Tell us the services your clients offer, your city and your brand, once.</li>
              <li>Every month we find local businesses in that niche and screen them. You only get the ones with a visible gap: a solid business that ChatGPT, Perplexity or Gemini leave out, or that drops out of the Google Maps top 3 a few miles out.</li>
              <li>Each report is white-label, covers the business&apos;s service area, leads with the gap, and comes with a short teaser email and image to send. We never contact anyone: you send it.</li>
              <li>Swap any report for a business you name yourself. Unused reports roll over one month.</li>
            </ul>
            {forSale ? (
              <div className="mt-5"><SubscribeButtons tiers={(Object.keys(PITCH_TIERS) as (keyof typeof PITCH_TIERS)[]).map((key) => ({ key, ...PITCH_TIERS[key] }))} /></div>
            ) : (
              <p className="mt-4 mb-0 text-[15px] text-fg">{Object.values(PITCH_TIERS).map((t) => `${t.label}: ${t.reports} reports a month for $${t.priceUsd}`).join(" · ")}. The plan is being switched on agency by agency: write to <a href={`mailto:${SUPPORT_EMAIL}`} className="text-fg underline underline-offset-[3px]">{SUPPORT_EMAIL}</a> to join.</p>
            )}
          </Panel>
          <EarlierReports {...(await loadEarlier(ctx.workspace.id, null))} />
          {ctx.isAdmin ? <Panel title="Operator: switch a plan on"><AdminPitchForm /></Panel> : null}
        </div>
      </>
    );
  }

  const slots = await periodSlots(ctx.workspace.id, plan.period_start);
  const month = monthView(plan, slots);
  const ready = setupComplete(plan);
  // Keep the month moving while the agency looks at it (one run at a time holds the plan).
  if (ready && plan.status === "active" && planIsIdle(plan)) {
    const workspaceId = ctx.workspace.id;
    after(async () => {
      const r = await runPitchPlan(workspaceId, 200_000).catch(() => null);
      if (r?.more && r.progressed) await chainPitchRun(workspaceId, 0);
    });
  }
  const batchIds = slots.map((s) => s.batch_id).filter((x): x is string => !!x);
  const { data: batches } = batchIds.length ? await dbAdmin().from("prospect_batches").select("id, rows").eq("workspace_id", ctx.workspace.id).in("id", batchIds) : { data: [] };
  const businessOf = new Map(((batches ?? []) as { id: string; rows: BatchRow[] }[]).map((b) => [b.id, b.rows?.[0]?.business_id ?? null]));
  const shown = [...slots].reverse();
  const owner = ctx.role === "owner";
  const until = new Date(plan.period_end).toISOString().slice(0, 10);
  const earlier = await loadEarlier(ctx.workspace.id, plan.period_start);

  return (
    <>
      <PageHeader title="Pitch plan" description={`${PITCH_TIERS[plan.tier].label}: ${plan.reports_per_month} white-label prospect reports a month. This month runs to ${until}${plan.source === "stripe" ? (plan.cancel_at_period_end ? ", when the plan ends (cancelled)." : ", then renews.") : "."}`} />
      <div className="flex flex-col gap-6">
        {plan.status === "past_due" ? (
          <Note tone="warn">The last payment did not go through. New reports pause until Stripe collects it; the reports you have keep working. Update your card from the link in Stripe&apos;s email, or write to {SUPPORT_EMAIL}.</Note>
        ) : null}
        {plan.source === "stripe" && owner ? (
          <Panel title="Subscription">
            <p className="mt-0 mb-3 text-[14px] text-muted-foreground">{plan.cancel_at_period_end ? `Cancelled: the plan stays on until ${until} and is not charged again.` : `Billed monthly through Stripe. The next month starts on ${until}.`}</p>
            <CancelPlanButton cancelling={!!plan.cancel_at_period_end} />
          </Panel>
        ) : null}
        <div className="grid grid-cols-[repeat(auto-fit,minmax(180px,1fr))] gap-4">
          <StatTile label="Ready this month" value={month.delivered} hint={`of ${month.reportsPerMonth + month.rollover}${month.rollover ? ` (${month.rollover} rolled over)` : ""}`} tone={month.delivered ? "good" : undefined} />
          <StatTile label="Being prepared" value={month.inProgress} hint={`up to ${month.perDay} new a day`} />
          <StatTile label="Still open" value={month.open} hint="unused reports roll over one month" />
        </div>

        <Panel title={ready ? "Setup" : "Setup: start here"}>
          <PitchSetupForm canEdit={owner} initial={{ niches: plan.niches, city: plan.city ?? "", country: plan.country, radius_miles: Number(plan.radius_miles), brand_name: plan.brand_name ?? "", brand_color: plan.brand_color ?? "", brand_website: plan.brand_website ?? "", logo_url: plan.logo_url ?? "" }} />
        </Panel>

        {ready ? (
          <Panel title="Name a business yourself">
            <p className="mt-0 mb-4 text-[14px] text-muted-foreground">Uses one of this month&apos;s reports for a business you choose, without the screen.</p>
            <NamedReportForm niches={plan.niches} disabled={!owner || month.open <= 0 || plan.status !== "active"} />
          </Panel>
        ) : null}

        <Panel title={`This month's reports (${slots.length})`}>
          {shown.length === 0 ? (
            <p className="m-0 text-[15px] text-muted-foreground">{ready ? "The first reports are being prepared. Each takes a few minutes; this page shows them as they are ready." : "Save the setup above to start."}</p>
          ) : (
            <ul className="m-0 flex list-none flex-col gap-4 p-0">
              {shown.map((s) => {
                const st = STATUS[s.status];
                const businessId = s.batch_id ? businessOf.get(s.batch_id) : null;
                return (
                  <li key={s.id} className="flex flex-col gap-3 rounded-xl border border-border bg-inset p-4">
                    <div className="flex flex-wrap items-center gap-2 text-[16px] font-semibold">
                      {s.business?.name ?? s.named?.name ?? `A ${s.niche} in ${plan.city}`}
                      <StatusChip tone={st.tone}>{st.label}</StatusChip>
                      <span className="text-[13px] font-normal text-dim">{s.kind === "named" ? "named by you" : `screened ${s.screened} ${s.screened === 1 ? "business" : "businesses"}`} · {s.niche}</span>
                    </div>
                    {s.gap?.verdict ? <p className="m-0 text-[14px] text-muted-foreground">{s.gap.verdict.summary}</p> : null}
                    {s.note ? <p className="m-0 text-[14px] text-muted-foreground">{s.note}</p> : null}
                    {s.status === "delivered" && s.report_slug ? (
                      <>
                        <span className="text-[14px]"><a href={`/r/${s.report_slug}`} target="_blank" rel="noreferrer" className="text-fg underline underline-offset-[3px]">Open the report</a> · ready <LocalTime iso={s.delivered_at ?? s.created_at} mode="date" /></span>
                        {s.batch_id && businessId ? <PitchPanel batchId={s.batch_id} businessId={businessId} /> : null}
                      </>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          )}
          <p className="mt-4 mb-0 text-[13px] text-dim">RankbyAI never contacts a business: copy the teaser into your own email. When no business with a visible gap turns up for a report, it stays open for later in the month.</p>
        </Panel>
        <EarlierReports {...earlier} />
      </div>
    </>
  );
}
