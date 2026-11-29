import Link from "next/link";
import { appAccess } from "@/lib/plan-access";
import { notFound } from "next/navigation";
import { AiGridMock, MapsGridMock } from "@/components/marketing/feature-mocks";
import { SampleTag } from "@/components/brand/primitives";
import type { SessionContext } from "@/lib/auth";
import { memberRead } from "@/lib/db/member-read";
import { isMockMode } from "@/lib/mock";
import { MAPS_GRID_SIZES } from "@/lib/pricing-constants";
import { getCreditBalance, getKeyStatuses, type ScanRow } from "@/lib/workspace-data";
import { includedScans } from "./included";
import { LocalTime } from "./local-time";
import { ScheduleActions } from "./m3-controls";
import { ScanForm, type FormBusiness } from "./scan-form";
import { ScanResult } from "./scan-result";
import { EmptyState, PageHeader, Panel, PrimaryLink, SecondaryLink, StatusChip, fmtUsd } from "./ui";
import { isServiceArea } from "@/lib/service-area";
import { businessLanguage, languageName } from "@/lib/countries";
import { QUESTIONS, defaultQuestionFor, questionLanguage } from "@/lib/scans/prompt";
import { parseRunLabel, type RunRole } from "@/lib/scans/consistency";
import { NOT_PACK_RUN } from "@/lib/packs/label";

const RUN_NAME: Record<RunRole, string> = { A1: "run 1", A2: "run 2", B1: "second question", B2: "second question again" };

/* Server-side page bodies shared by the AI Visibility and Maps Grid sections. */

const COPY = {
  ai: {
    title: "AI Visibility",
    path: "ai-visibility",
    description: "Ask ChatGPT, Perplexity and Gemini the same prompt at every point of a map grid, and see where they name the business.",
    run: "New AI check",
    empty: "Run your first AI check to see which businesses AI assistants name around your client, and where your client is missing.",
  },
  maps: {
    title: "Maps Grid",
    path: "maps-grid",
    description: `Google Maps rank for a keyword at every point of a grid, from ${MAPS_GRID_SIZES[0]}×${MAPS_GRID_SIZES[0]} to ${MAPS_GRID_SIZES[MAPS_GRID_SIZES.length - 1]}×${MAPS_GRID_SIZES[MAPS_GRID_SIZES.length - 1]}, with the top 20 at each pin. Skip the points you do not want tracked.`,
    run: "New Maps grid",
    empty: "Run your first Maps grid to see where the business ranks on Google Maps across its area.",
  },
} as const;

/** The default AI question for a business, the language it is in, and an example service word. */
function questionFor(b: { ask_in_language: boolean | null; language: string | null; country: string | null }) {
  const q = { ask_in_language: b.ask_in_language, language: businessLanguage(b) };
  const lang = questionLanguage(q);
  return { question: defaultQuestionFor(q), questionLanguage: lang === "en" ? null : (languageName(lang) ?? null), serviceExample: QUESTIONS[lang]?.serviceExample ?? null };
}

export async function ScanIndexPage({ ctx, kind, businessId }: { ctx: SessionContext; kind: "ai" | "maps"; businessId?: string }) {
  const copy = COPY[kind];
  const ws = ctx.workspace;
  // Every read is filtered by the session's workspace id and goes through memberRead: a failed
  // read throws (the page's error state shows) instead of looking like "Add a business first".
  const [{ data: bizRows }, keyRows, credits, included, { data: scanRows }, { data: scheduleRows }] = await Promise.all([
    memberRead("Businesses", ws.id, (db) => db.from("businesses").select("id, name, city, country, address, cid, primary_category, lat, lng, language, ask_in_language").eq("workspace_id", ws.id).order("created_at", { ascending: false }).limit(500)),
    getKeyStatuses(ws.id),
    getCreditBalance(ws.id),
    includedScans(ws.id),
    memberRead("Scan history", ws.id, (db) =>
      db
        .from("scans")
        .select("id, business_id, kind, grid_size, skip_points, status, funding, keyword, niche, engines, est_cost_usd, actual_cost_usd, summary, created_at, finished_at, label, businesses(name)")
        .eq("workspace_id", ws.id)
        .eq("kind", kind)
        .or(NOT_PACK_RUN)
        .order("created_at", { ascending: false })
        .limit(50),
    ),
    memberRead("Schedules", ws.id, (db) =>
      db.from("tracked_queries").select("id, business_id, keyword, niche, grid_size, skip_points, schedule, next_run_at, active, funding, businesses(name)").eq("workspace_id", ws.id).eq("kind", kind).neq("schedule", "none").order("created_at", { ascending: false }).limit(100),
    ),
  ]);
  const schedules = (scheduleRows ?? []) as unknown as { id: string; keyword: string | null; niche: string | null; grid_size: number; skip_points: number[] | null; schedule: string; next_run_at: string | null; active: boolean; funding: string; businesses: { name: string } | null }[];
  type BizRow = { id: string; name: string; city: string | null; country: string | null; address: string | null; cid: string | null; primary_category: string | null; lat: number | null; lng: number | null; language: string | null; ask_in_language: boolean | null };
  const businesses: FormBusiness[] = ((bizRows ?? []) as BizRow[]).map((b) => ({
    id: b.id, name: b.name, city: b.city, category: b.primary_category, lat: b.lat, lng: b.lng, country: b.country,
    serviceArea: isServiceArea(b),
    ...questionFor(b),
  }));
  const scans = (scanRows ?? []) as unknown as (ScanRow & { skip_points?: number[] | null; label?: string | null })[];
  const mock = isMockMode();
  const has = (p: string) => mock || keyRows.some((k) => k.provider === p && k.status === "valid");
  const keys = { dataforseo: has("dataforseo"), openai: has("openai"), perplexity: has("perplexity"), gemini: has("gemini") };
  const { locked, keysAllowed } = appAccess(ws.plan, credits);

  return (
    <>
      <PageHeader title={copy.title} description={copy.description} />

      {locked ? (
        <div className="mb-6 flex flex-col gap-3">
          <span className="flex flex-wrap items-center gap-2 text-[13px] text-dim"><SampleTag /> A preview of this screen with fictional data. Real scans need a scan pack or lifetime access.</span>
          <div className="overflow-hidden rounded-[14px] border border-border bg-bg-alt p-[clamp(12px,2vw,24px)] pb-0">{kind === "ai" ? <AiGridMock /> : <MapsGridMock />}</div>
        </div>
      ) : null}

      {businesses.length === 0 ? (
        <EmptyState
          title="Add a business first"
          body="A scan is centred on a business's Google listing. Add one, then come back here."
          action={<PrimaryLink href="/app/businesses">Add a business</PrimaryLink>}
        />
      ) : (
        <Panel title={copy.run}>
          <ScanForm kind={kind} businesses={businesses} keys={keys} credits={credits} included={included} locked={locked} keysAllowed={keysAllowed} defaultBusinessId={businessId} />
        </Panel>
      )}

      {schedules.length ? (
        <Panel title="Schedules" className="mt-6">
          <ul className="m-0 flex list-none flex-col p-0">
            {schedules.map((t) => (
              <li key={t.id} className="flex flex-wrap items-center justify-between gap-3 border-b border-line py-3 last:border-b-0">
                <span className="flex min-w-0 flex-col gap-[2px]">
                  <span className="truncate text-[15px] font-medium">{t.businesses?.name ?? "Business"} · “{t.niche ?? t.keyword}” · {t.grid_size}×{t.grid_size}{t.skip_points?.length ? `, ${t.skip_points.length} skipped` : ""}</span>
                  <span className="text-[13px] text-dim">
                    {t.schedule} · {t.funding === "byok" ? "on your keys" : "included scans"} · {t.active ? <>next run <LocalTime iso={t.next_run_at} /></> : "paused"}
                  </span>
                </span>
                <span className="flex items-center gap-3">
                  <StatusChip tone={t.active ? "good" : "idle"}>{t.active ? "active" : "paused"}</StatusChip>
                  <ScheduleActions id={t.id} active={t.active} />
                </span>
              </li>
            ))}
          </ul>
        </Panel>
      ) : null}

      <Panel title="History" className="mt-6">
        {scans.length === 0 ? (
          <p className="m-0 text-[15px] text-muted-foreground">{copy.empty}</p>
        ) : (
          <ul className="m-0 flex list-none flex-col p-0">
            {scans.map((s) => {
              const sum = s.summary as { points?: number; points_mentioned?: number; avg_rank?: number | null; top3_points?: number; points_done?: number };
              // Points actually checked: the summary's count once finished, else the grid minus skipped points.
              const active = sum.points ?? s.grid_size * s.grid_size - (s.skip_points?.length ?? 0);
              const run = parseRunLabel(s.label);
              return (
                <li key={s.id} className="border-b border-line last:border-b-0">
                  <Link href={`/app/${copy.path}/${s.id}`} className="flex flex-wrap items-center justify-between gap-3 py-3 no-underline">
                    <span className="flex min-w-0 flex-col gap-[2px]">
                      <span className="truncate text-[15px] font-medium text-fg">{s.businesses?.name ?? "Business"} · “{s.niche ?? s.keyword}”</span>
                      <span className="text-[13px] text-dim">
                        {s.grid_size}×{s.grid_size} · <LocalTime iso={s.created_at} /> ·{" "}
                        {kind === "ai" ? `named at ${sum.points_mentioned ?? 0}/${active} points` : `avg rank ${sum.avg_rank ?? "—"} · top-3 at ${sum.top3_points ?? 0}/${sum.points_done ?? active}`}
                        {run ? ` · consistency check, ${RUN_NAME[run.role]}` : ""}
                      </span>
                    </span>
                    <span className="flex items-center gap-3">
                      <span className="font-mono text-[13px] text-muted-foreground">{fmtUsd(s.actual_cost_usd ?? s.est_cost_usd, 3)}</span>
                      <StatusChip tone={s.status === "done" ? "good" : s.status === "failed" ? "bad" : s.status === "partial" ? "warn" : "idle"}>{s.status}</StatusChip>
                    </span>
                  </Link>
                  {run ? <Link href={`/app/compare?kind=ai&business=${s.business_id}&group=${run.group}`} className="mb-3 inline-block text-[13px] text-muted-foreground underline underline-offset-2 hover:text-fg">Open the consistency check</Link> : null}
                </li>
              );
            })}
          </ul>
        )}
      </Panel>
    </>
  );
}

export async function ScanDetailPage({ ctx, kind, scanId }: { ctx: SessionContext; kind: "ai" | "maps"; scanId: string }) {
  const copy = COPY[kind];
  if (!/^[0-9a-f-]{36}$/.test(scanId)) notFound();
  const wsId = ctx.workspace.id;
  // The scan is fetched by id AND by the session's workspace id; a failed read throws, and only
  // "no such scan in this workspace" is a 404.
  const { data: found } = await memberRead("Scan", wsId, (db) => db.from("scans").select("id, kind, business_id, tracked_query_id, businesses(id, name)").eq("id", scanId).eq("workspace_id", wsId).maybeSingle());
  const scan = found as unknown as { id: string; kind: string; business_id: string; businesses: { id: string; name: string } | { id: string; name: string }[] | null } | null;
  if (!scan || scan.kind !== kind) notFound();
  const business = (Array.isArray(scan.businesses) ? scan.businesses[0] : scan.businesses) as { id: string; name: string } | null;
  const { data: siblings } = await memberRead("Other scans of this business", wsId, (db) =>
    db.from("scans").select("id, grid_size, keyword, niche, status, created_at").eq("workspace_id", wsId).eq("business_id", scan.business_id).eq("kind", kind).or(NOT_PACK_RUN).order("created_at", { ascending: false }).limit(12),
  );
  const history = (siblings ?? []) as { id: string; grid_size: number; keyword: string | null; niche: string | null; status: string; created_at: string }[];
  return (
    <>
      <PageHeader
        title={business?.name ?? copy.title}
        description={<Link href={`/app/${copy.path}`} className="text-muted-foreground no-underline hover:text-fg">← {copy.title}</Link>}
        actions={
          <>
            {business ? <SecondaryLink href={`/app/businesses/${business.id}`}>Business page</SecondaryLink> : null}
            {history.length > 1 ? <SecondaryLink href={`/app/compare?kind=${kind}&business=${scan.business_id}&b=${scan.id}`}>Compare with another scan</SecondaryLink> : null}
            <PrimaryLink href={`/app/${copy.path}?business=${scan.business_id}`}>Run again</PrimaryLink>
          </>
        }
      />
      {history.length > 1 ? (
        <nav aria-label="Scan history" className="mb-5 flex flex-wrap items-center gap-2 text-[13px]">
          <span className="text-dim">History:</span>
          {history.map((h) => (
            <Link
              key={h.id}
              href={`/app/${copy.path}/${h.id}`}
              aria-current={h.id === scan.id ? "page" : undefined}
              className={`rounded-full border px-3 py-1 no-underline ${h.id === scan.id ? "border-fg bg-fg text-[#0b0b0b]" : "border-border-strong text-muted-foreground hover:text-fg"}`}
            >
              <LocalTime iso={h.created_at} mode="day" /> · {h.grid_size}×{h.grid_size}
            </Link>
          ))}
        </nav>
      ) : null}
      <ScanResult scanId={scan.id} businessName={business?.name ?? "the business"} />
    </>
  );
}
