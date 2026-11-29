import type { Metadata } from "next";
import Link from "next/link";
import { LocalTime } from "@/components/app/local-time";
import { userRead } from "@/components/app/reads";
import { EmptyState, PageHeader, Panel, StatTile, inputClass } from "@/components/app/ui";
import { AiDisclaimer, ctaClass, secondaryClass } from "@/components/brand/primitives";
import { DotGrid, aiCellColors, mapsCellColors, pointName, skippedCell, type CellView } from "@/components/brand/grid";
import { requireSession } from "@/lib/auth";
import { memberRead } from "@/lib/db/member-read";
import { ENGINE_LABEL } from "@/lib/pricing-constants";
import { compareAi, compareHeadline, compareMaps, samePlace, type AiCompareSample, type MapsComparePoint } from "@/lib/scans/compare";
import { ScanSelect } from "./scan-select";
import { CompareViewed } from "./viewed";
import { DEFAULT_PROMPT_TEMPLATE } from "@/lib/scans/prompt";
import { ChangeNotePanel } from "@/components/app/change-note";
import { ConsistencyView } from "@/components/app/consistency-view";
import { withoutSideRuns } from "@/lib/scans/consistency";
import { changeNoteMarkdown } from "@/lib/scans/change-note";
import { loadChangeNote, type Read } from "@/lib/scans/change-note-data";
import { NOT_PACK_RUN } from "@/lib/packs/label";

export const metadata: Metadata = { title: "Compare scans" };

interface ScanLite {
  id: string;
  kind: "ai" | "maps";
  grid_size: number;
  center_lat: number | null;
  center_lng: number | null;
  radius_miles: number | string | null;
  prompt_template: string | null;
  label?: string | null;
  keyword: string | null;
  niche: string | null;
  status: string;
  created_at: string;
}

const uuid = /^[0-9a-f-]{36}$/;
const signed = (n: number) => (n > 0 ? `+${n}` : n < 0 ? `−${Math.abs(n)}` : "±0");

/** Delta chip per point: ▲ better, ▼ worse, = unchanged, · no comparison possible. */
function deltaCell(key: string, delta: number | null, title: string): CellView {
  if (delta == null) return { key, bg: "var(--rb-well)", fg: "var(--rb-faint)", label: "·", title: `${title}: no comparison` };
  if (delta > 0) return { key, bg: "var(--rb-g1)", fg: "var(--rb-bg)", label: `▲${delta}`, title: `${title}: improved by ${delta}` };
  if (delta < 0) return { key, bg: "var(--rb-orange)", fg: "var(--rb-bg)", label: `▼${Math.abs(delta)}`, title: `${title}: declined by ${Math.abs(delta)}` };
  return { key, bg: "var(--rb-none)", fg: "var(--rb-muted)", label: "=", title: `${title}: unchanged` };
}

export default async function ComparePage({ searchParams }: { searchParams: Promise<{ kind?: string; business?: string; a?: string; b?: string; group?: string; view?: string }> }) {
  const ctx = await requireSession("/app/compare");
  const sp = await searchParams;
  const kind = sp.kind === "maps" ? "maps" : "ai";
  const wsId = ctx.workspace.id;

  // Workspace-filtered reads through memberRead: a failed read throws (error state) instead of
  // looking like "no businesses" or "no scans". The business id comes from the URL, so the scans
  // read carries the workspace filter itself as well.
  const { data: bizRows } = await memberRead("Businesses", wsId, (db) => db.from("businesses").select("id, name").eq("workspace_id", wsId).order("name").limit(500));
  const businesses = (bizRows ?? []) as { id: string; name: string }[];
  const businessId = sp.business && uuid.test(sp.business) ? sp.business : businesses[0]?.id;
  const business = businesses.find((b) => b.id === businessId);

  const { data: scanRows } = businessId
    ? await memberRead("Scans to compare", wsId, (db) =>
        db.from("scans").select("id, kind, grid_size, keyword, niche, status, created_at, center_lat, center_lng, radius_miles, prompt_template, label").eq("workspace_id", wsId).eq("business_id", businessId).eq("kind", kind).in("status", ["done", "partial"]).or(NOT_PACK_RUN).order("created_at", { ascending: false }).limit(60),
      )
    : { data: [] };
  const scans = (scanRows ?? []) as ScanLite[];
  // Default: the latest scan (b) against the one before it (a). Repeat and second-language runs of a
  // consistency check are never the default: they would compare a scan with its own repeat.
  const regular = withoutSideRuns(scans);
  const b = scans.find((s) => s.id === sp.b) ?? regular[0] ?? scans[0];
  const a = scans.find((s) => s.id === sp.a && s.id !== b?.id) ?? regular.find((s) => s.id !== b?.id && new Date(s.created_at) <= new Date(b?.created_at ?? 0)) ?? regular.find((s) => s.id !== b?.id) ?? scans.find((s) => s.id !== b?.id);
  const base = `/app/${kind === "ai" ? "ai-visibility" : "maps-grid"}`;
  // With nothing to compare yet, the empty state below holds the page's one primary action.
  const ready = !!(business && a && b);

  const header = (
    <PageHeader
      title="Compare scans"
      description="Pick two scans of the same business. The earlier one is “before”, the later one “after”."
      actions={
        <form method="get" className="flex max-w-full min-w-0 flex-wrap items-end gap-2">
          <label className="flex min-w-0 flex-col gap-1 text-[12px] text-dim">Type
            <select name="kind" defaultValue={kind} className={`${inputClass} py-[7px] text-[13px]`}><option value="ai">AI grid</option><option value="maps">Maps grid</option></select>
          </label>
          <label className="flex min-w-0 flex-col gap-1 text-[12px] text-dim">Business
            <select name="business" defaultValue={businessId} className={`${inputClass} py-[7px] text-[13px]`}>{businesses.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>
          </label>
          {scans.length >= 2 ? (
            <>
              <ScanSelect name="a" label="Before" defaultValue={a?.id} scans={scans} />
              <ScanSelect name="b" label="After" defaultValue={b?.id} scans={scans} />
            </>
          ) : null}
          <button type="submit" className={ready ? ctaClass("sm", "h-[36px] cursor-pointer border-0") : secondaryClass("h-[36px] cursor-pointer")}><span>{ready ? "Compare" : "Show"}</span></button>
        </form>
      }
    />
  );

  // A consistency check (from the scan form): its runs and how stable the answers were.
  const group = kind === "ai" && sp.group && uuid.test(sp.group) ? sp.group : null;
  if (group) {
    return (
      <>
        {header}
        <p className="mt-0 mb-6 border-l-2 border-fg py-1 pl-4 text-[19px] leading-snug font-medium">Consistency check{business ? `: ${business.name}` : ""}</p>
        <ConsistencyView query={{ group_id: group }} base={base} />
      </>
    );
  }

  if (!business || !a || !b) {
    return (
      <>
        {header}
        <EmptyState
          title={business ? "This needs two finished scans" : "Add a business first"}
          body={business ? `${business.name} has ${scans.length} finished ${kind === "ai" ? "AI" : "Maps"} ${scans.length === 1 ? "scan" : "scans"}. Run another one, then compare before and after.` : "Compare shows what changed between two scans of one business."}
          action={<Link href={business ? `${base}?business=${business.id}` : "/app/businesses"} className={ctaClass("sm")}><span>{business ? "Run a scan" : "Add a business"}</span><span aria-hidden>→</span></Link>}
        />
      </>
    );
  }
  // Order by date so "before" is always the older scan, whatever the selects said.
  const [before, after] = new Date(a.created_at) <= new Date(b.created_at) ? [a, b] : [b, a];
  // scan_points and ai_samples have no workspace_id column, so they stay signed-in reads under
  // row-level security that throw on failure (components/app/reads). Both scan ids come from the
  // workspace-filtered read above.
  const pointRows = await userRead("Grid points", (db) => db.from("scan_points").select("scan_id, idx, row, col, rank, status, zoom").in("scan_id", [before.id, after.id]).order("idx"));
  const pts = (pointRows ?? []) as { scan_id: string; idx: number; row: number; col: number; rank: number | null; status: string }[];
  const where = (idx: number) => {
    const p = pts.find((x) => x.scan_id === after.id && x.idx === idx);
    return p ? `Point ${pointName(p.row, p.col)}` : `Point ${idx + 1}`;
  };

  let body: React.ReactNode;
  let headline: string;
  const view = kind === "ai" && sp.view === "consistency" ? "consistency" : "change";
  const viewHref = (v: string) => `/app/compare?kind=ai&business=${business.id}&a=${before.id}&b=${after.id}${v === "consistency" ? "&view=consistency" : ""}`;
  const toggle = kind === "ai" ? (
    <nav aria-label="Comparison" className="mb-5 flex gap-2 text-[14px]">
      {[["change", "Before and after"], ["consistency", "Consistency"]].map(([v, label]) => (
        <Link key={v} href={viewHref(v)} aria-current={view === v ? "page" : undefined} className={view === v ? ctaClass("sm", "no-underline") : secondaryClass("no-underline")}>{label}</Link>
      ))}
    </nav>
  ) : null;
  if (view === "consistency") {
    return (
      <>
        <CompareViewed kind={kind} />
        {header}
        {toggle}
        <p className="mt-0 mb-5 text-[14px] text-muted-foreground">How much of the difference between these two scans is normal variation: the mention decisions that agreed and the names in both, point by point. Two runs of the same question are the baseline; two different questions (another language or wording) are compared against it.</p>
        <ConsistencyView query={{ a: before.id, b: after.id }} base={base} />
      </>
    );
  }
  if (kind === "ai") {
    const sampleRows = await userRead("AI answers", (db) => db.from("ai_samples").select("scan_id, point_idx, engine, status, mentioned, mention_position").in("scan_id", [before.id, after.id]));
    const all = (sampleRows ?? []) as (AiCompareSample & { scan_id: string })[];
    const sa = all.filter((s) => s.scan_id === before.id);
    const sb = all.filter((s) => s.scan_id === after.id);
    const c = compareAi(sa, sb, before.grid_size, after.grid_size, samePlace(before, after));
    headline = compareHeadline("ai", c);
    const skippedAt = (scanId: string, idx: number) => pts.some((p) => p.scan_id === scanId && p.idx === idx && p.status === "skipped");
    const grid = (samples: AiCompareSample[], n: number, scanId: string): CellView[] =>
      Array.from({ length: n * n }, (_, idx) => {
        if (skippedAt(scanId, idx)) return { key: String(idx), ...skippedCell(where(idx).replace(/^Point /, "")) };
        const done = samples.filter((s) => s.point_idx === idx && s.status === "done");
        const hits = done.filter((s) => s.mentioned);
        const best = hits.length ? Math.min(...hits.map((s) => s.mention_position ?? 5)) : null;
        return { key: String(idx), ...aiCellColors(best), label: done.length ? `${hits.length}/${done.length}` : "!", title: `${where(idx)}: named by ${hits.length} of ${done.length} engines` };
      });
    // "Why it changed": the same note as the API's get_change_note, from these two scans. Workspace
    // tables through memberRead, answers and findings as signed-in reads (both throw on failure).
    const ws: Read = async (what, run) => (await memberRead(what, wsId, (db) => run(db))).data;
    const rows: Read = (what, run) => userRead(what, run);
    const loaded = await loadChangeNote({ ws, rows }, wsId, { a: before.id, b: after.id });
    const noteBody = loaded.ok ? <ChangeNotePanel note={loaded.note} markdown={changeNoteMarkdown(loaded.note)} /> : <p className="m-0 text-[14px] text-muted-foreground">{loaded.message}</p>;
    // A question asked differently (other wording or language) changes the answers by itself.
    const sameQuestion = (before.prompt_template ?? DEFAULT_PROMPT_TEMPLATE) === (after.prompt_template ?? DEFAULT_PROMPT_TEMPLATE);
    body = (
      <>
        {!sameQuestion ? (
          <p role="note" className="mt-0 mb-4 rounded-xl border border-border-strong bg-surface-2 px-4 py-3 text-[14px] text-muted-foreground">
            These two checks asked the assistants a different question (other wording or another language). Part of any change can come from the question itself.
          </p>
        ) : null}
        <div className="grid grid-cols-[repeat(auto-fit,minmax(180px,1fr))] gap-4">
          <StatTile label="Points where AI names the business" value={signed(c.pointsMentioned.delta)} hint={`${c.pointsMentioned.before} → ${c.pointsMentioned.after} of ${c.pointsMentioned.total}`} tone={c.pointsMentioned.delta > 0 ? "good" : c.pointsMentioned.delta < 0 ? "bad" : undefined} />
          {c.engines.map((e) => (
            <StatTile key={e.engine} label={ENGINE_LABEL[e.engine].short} value={e.delta == null ? "—" : signed(e.delta)} hint={e.before == null || e.after == null ? "Not available in both scans" : `${e.before}/${e.beforeDone} → ${e.after}/${e.afterDone} points`} tone={(e.delta ?? 0) > 0 ? "good" : (e.delta ?? 0) < 0 ? "bad" : undefined} />
          ))}
        </div>
        <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-3">
          <Panel title={<>Before · <LocalTime iso={before.created_at} /></>}><DotGrid n={before.grid_size} cells={grid(sa, before.grid_size, before.id)} fontPx={12} gapPx={7} /></Panel>
          <Panel title={<>After · <LocalTime iso={after.created_at} /></>}><DotGrid n={after.grid_size} cells={grid(sb, after.grid_size, after.id)} fontPx={12} gapPx={7} /></Panel>
          <Panel title="Change per point">
            {c.samePoints ? (
              <>
                <DotGrid n={after.grid_size} cells={c.points.map((p) => deltaCell(String(p.idx), p.delta, where(p.idx)))} fontPx={12} gapPx={7} />
                <p className="mt-3 mb-0 text-[13px] text-dim">{c.improved} improved · {c.declined} declined. The number is the change in how many engines named the business.</p>
              </>
            ) : <p className="m-0 text-[14px] text-muted-foreground">These scans used different grids (size, centre or radius), so points cannot be matched one to one. The metrics above still compare.</p>}
          </Panel>
        </div>
        <div className="mt-6">
          <Panel title="Why it changed">{noteBody}</Panel>
        </div>
        <AiDisclaimer className="mt-4" />
      </>
    );
  } else {
    const pa: MapsComparePoint[] = pts.filter((p) => p.scan_id === before.id);
    const pb: MapsComparePoint[] = pts.filter((p) => p.scan_id === after.id);
    const c = compareMaps(pa, pb, samePlace(before, after));
    headline = compareHeadline("maps", c);
    const grid = (points: MapsComparePoint[]): CellView[] =>
      points.map((p) => p.status === "skipped" ? { key: String(p.idx), ...skippedCell(where(p.idx).replace(/^Point /, "")) } : (p.status === "done" ? { key: String(p.idx), ...mapsCellColors(p.rank), title: `${where(p.idx)}: ${p.rank ? `rank #${p.rank}` : "not in the top 20"}` } : { key: String(p.idx), bg: "var(--rb-well)", fg: "var(--rb-faint)", label: "!", title: `${where(p.idx)}: no result` }));
    body = (
      <>
        <div className="grid grid-cols-[repeat(auto-fit,minmax(180px,1fr))] gap-4">
          <StatTile label="Average rank" value={c.avgRank.delta == null ? "—" : c.avgRank.delta > 0 ? `▲ ${c.avgRank.delta}` : c.avgRank.delta < 0 ? `▼ ${Math.abs(c.avgRank.delta)}` : "±0"} hint={`${c.avgRank.before ?? "—"} → ${c.avgRank.after ?? "—"} (lower is better)`} tone={(c.avgRank.delta ?? 0) > 0 ? "good" : (c.avgRank.delta ?? 0) < 0 ? "bad" : undefined} />
          <StatTile label="Top-3 points" value={signed(c.top3.delta)} hint={`${c.top3.before} → ${c.top3.after}`} tone={c.top3.delta > 0 ? "good" : c.top3.delta < 0 ? "bad" : undefined} />
          {c.samePoints ? <StatTile label="Points improved" value={c.improved} hint={`${c.declined} declined · ${c.unchanged} unchanged`} tone={c.improved > c.declined ? "good" : undefined} /> : null}
        </div>
        <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-3">
          <Panel title={<>Before · <LocalTime iso={before.created_at} /></>}><DotGrid n={before.grid_size} cells={grid(pa)} fontPx={before.grid_size >= 9 ? 9 : 11} gapPx={4} /></Panel>
          <Panel title={<>After · <LocalTime iso={after.created_at} /></>}><DotGrid n={after.grid_size} cells={grid(pb)} fontPx={after.grid_size >= 9 ? 9 : 11} gapPx={4} /></Panel>
          <Panel title="Change per point">
            {c.samePoints ? (
              <>
                <DotGrid n={after.grid_size} cells={c.points.map((p) => deltaCell(String(p.idx), p.delta, where(p.idx)))} fontPx={after.grid_size >= 9 ? 8 : 10} gapPx={4} />
                <p className="mt-3 mb-0 text-[13px] text-dim">▲ = positions gained, ▼ = positions lost. Not in the top 20 counts as 21.{c.differentView ? ` ${c.differentView} ${c.differentView === 1 ? "point was" : "points were"} searched over a wider area in one scan only (Google showed too few businesses close by), so ${c.differentView === 1 ? "it is" : "they are"} not compared one to one.` : ""}</p>
              </>
            ) : <p className="m-0 text-[14px] text-muted-foreground">These scans used different grids (size, centre or radius), so points cannot be matched one to one. The metrics above still compare.</p>}
          </Panel>
        </div>
      </>
    );
  }

  return (
    <>
      <CompareViewed kind={kind} />
      {header}
      {toggle}
      <p className="mt-0 mb-6 border-l-2 border-fg py-1 pl-4 text-[19px] leading-snug font-medium">
        {business.name}: {headline}
      </p>
      {(before.niche ?? before.keyword) !== (after.niche ?? after.keyword) ? (
        <div role="note" className="mb-5 rounded-xl border border-amber/50 bg-surface-2 px-4 py-3 text-[14px] text-amber">These two scans used different keywords, so the change mixes two questions.</div>
      ) : null}
      {body}
    </>
  );
}
