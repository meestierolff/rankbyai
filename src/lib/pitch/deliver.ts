import "server-only";
import { logHouseSpend } from "@/lib/cost-guard";
import { dbAdmin } from "@/lib/db/clients";
import { cronEnv, publicEnv } from "@/lib/env";
import { resolveCredentials } from "@/lib/keys";
import { ENGINES } from "@/lib/pricing-constants";
import { createPlanBatch, discover, processBatch, resolveRows, type BatchRow, type Candidate } from "@/lib/prospects/batch";
import { addMonth, available, isPitchTier, isSolid, perDay, PITCH_MAX_NICHES, PITCH_RADII, PITCH_SLOT_CAP_USD, PITCH_TIERS, rolloverAfter, SLOT_STATUSES_USING, type GapVerdict, type PitchTier, type ScreenEvidence } from "./rules";
import { reportUpperBoundUsd, screenCandidate, screenUpperBoundUsd } from "./screen";

/**
 * Pitch plan delivery (conversion brief 2b). Each month the plan opens `reports_per_month` reports
 * (plus last month's unused ones), a few a day. An automatic report screens businesses from a search of
 * the plan's niche and city until one shows a visible gap, then builds an ordinary prospect report for it
 * (lib/prospects/batch). A named report skips the screen. Every report is held to PITCH_SLOT_CAP_USD of
 * house spend, the screens of the businesses that did not pass included, and is stamped with the agency's
 * brand when it is delivered, so a link already sent keeps that brand. RankbyAI never contacts anyone.
 *
 * Work moves forward in short runs (`runPitchPlan`), started by the daily cron, by the agency's page, by a
 * finished batch, and by itself while work remains (`chainPitchRun`). One run at a time holds a plan.
 */

export interface PitchPlanRow {
  workspace_id: string;
  tier: PitchTier;
  reports_per_month: number;
  status: "active" | "past_due" | "canceled";
  source: "admin" | "stripe";
  niches: string[];
  city: string | null;
  country: string;
  radius_miles: number | string;
  brand_name: string | null;
  brand_color: string | null;
  brand_website: string | null;
  logo_url: string | null;
  period_start: string;
  period_end: string;
  rollover: number;
  candidates: Record<string, { fetched_at: string; items: Candidate[] }>;
  lease_until: string | null;
  stripe_subscription_id?: string | null;
  /** The agency cancelled: the plan stays on until period_end, then ends (lib/pitch/subscription). */
  cancel_at_period_end?: boolean;
}

export interface PitchSlotRow {
  id: string;
  workspace_id: string;
  period_start: string;
  kind: "auto" | "named";
  status: "queued" | "screening" | "building" | "delivered" | "unfilled" | "failed";
  niche: string;
  named: { name: string; city: string } | null;
  business: Candidate | null;
  gap: { verdict: GapVerdict; evidence: ScreenEvidence } | null;
  screened: number;
  scan_ids: string[];
  refs: string[];
  batch_id: string | null;
  report_slug: string | null;
  spent_usd: number | string;
  note: string | null;
  created_at: string;
  delivered_at: string | null;
}

const USING = SLOT_STATUSES_USING;
const CANDIDATES_FRESH_MS = 7 * 86_400_000;
const RESCREEN_AFTER_MS = 90 * 86_400_000;
const slotRef = (slotId: string) => `pitch_slot:${slotId}`;

export async function getPitchPlan(workspaceId: string): Promise<PitchPlanRow | null> {
  const { data } = await dbAdmin().from("pitch_plans").select("*").eq("workspace_id", workspaceId).maybeSingle<PitchPlanRow>();
  return data ?? null;
}

export async function periodSlots(workspaceId: string, periodStart: string): Promise<PitchSlotRow[]> {
  const { data } = await dbAdmin().from("pitch_slots").select("*").eq("workspace_id", workspaceId).eq("period_start", periodStart).order("created_at");
  return (data ?? []) as PitchSlotRow[];
}

export const usedOf = (slots: PitchSlotRow[]) => slots.filter((s) => (USING as readonly string[]).includes(s.status)).length;

/** What the agency's page shows for the month. */
export function monthView(plan: PitchPlanRow, slots: PitchSlotRow[]) {
  const used = usedOf(slots);
  return {
    reportsPerMonth: plan.reports_per_month,
    rollover: plan.rollover,
    delivered: slots.filter((s) => s.status === "delivered").length,
    inProgress: slots.filter((s) => s.status === "queued" || s.status === "screening" || s.status === "building").length,
    open: available({ reportsPerMonth: plan.reports_per_month, rollover: plan.rollover, used }),
    perDay: perDay(plan.reports_per_month),
  };
}

// ───────────────────────── switching on, setup ─────────────────────────

/** The operator switches a plan on for a workspace (/admin), or a subscription does (slice B). The month starts now. */
export async function enablePitchPlan(input: { workspaceId: string; tier: PitchTier; source: "admin" | "stripe"; now?: Date }): Promise<void> {
  const now = input.now ?? new Date();
  const reports = PITCH_TIERS[input.tier].reports;
  const existing = await getPitchPlan(input.workspaceId);
  const admin = dbAdmin();
  if (existing) {
    const fresh = existing.status !== "active";
    await admin.from("pitch_plans").update({
      tier: input.tier, reports_per_month: reports, status: "active", source: input.source, updated_at: now.toISOString(),
      ...(fresh ? { period_start: now.toISOString(), period_end: addMonth(now).toISOString(), rollover: 0 } : {}),
    }).eq("workspace_id", input.workspaceId);
    return;
  }
  const { error } = await admin.from("pitch_plans").insert({
    workspace_id: input.workspaceId, tier: input.tier, reports_per_month: reports, status: "active", source: input.source,
    period_start: now.toISOString(), period_end: addMonth(now).toISOString(), rollover: 0,
  });
  if (error) throw new Error(`pitch plan insert failed: ${error.message}`);
}

export async function endPitchPlan(workspaceId: string): Promise<void> {
  await dbAdmin().from("pitch_plans").update({ status: "canceled", updated_at: new Date().toISOString() }).eq("workspace_id", workspaceId);
}

export interface PitchSetup {
  niches: string[];
  city: string;
  country: string;
  radius_miles: number;
  brand_name: string;
  brand_color: string | null;
  brand_website: string | null;
  logo_url: string | null;
}

const httpUrl = (v: unknown, httpsOnly = false): string | null => {
  if (typeof v !== "string" || !v.trim()) return null;
  try {
    const u = new URL(v.trim());
    if (u.protocol !== "https:" && (httpsOnly || u.protocol !== "http:")) return null;
    return u.toString().slice(0, httpsOnly ? 500 : 300);
  } catch {
    return null;
  }
};

/** Checks the agency's setup; every field is stored as validated here and checked again where it is used. */
export function validateSetup(raw: Record<string, unknown>): { ok: true; value: PitchSetup } | { ok: false; message: string } {
  const niches = (Array.isArray(raw.niches) ? raw.niches : String(raw.niches ?? "").split(","))
    .map((n) => String(n).trim().toLowerCase()).filter(Boolean);
  const unique = [...new Set(niches)];
  if (!unique.length || unique.length > PITCH_MAX_NICHES || unique.some((n) => n.length < 2 || n.length > 80)) return { ok: false, message: `Enter 1 to ${PITCH_MAX_NICHES} services your clients offer, for example “dentist, orthodontist”.` };
  const city = String(raw.city ?? "").trim();
  if (city.length < 2 || city.length > 120) return { ok: false, message: "Enter the city you work in, for example “Austin, TX”." };
  const country = String(raw.country ?? "US").trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(country)) return { ok: false, message: "Choose a country." };
  const radius = Number(raw.radius_miles);
  if (!(PITCH_RADII as readonly number[]).includes(radius)) return { ok: false, message: `The radius is one of ${PITCH_RADII.join(", ")} miles.` };
  const brandName = String(raw.brand_name ?? "").trim();
  if (brandName.length < 1 || brandName.length > 80) return { ok: false, message: "Enter your agency's name: it is the brand on every report." };
  const color = typeof raw.brand_color === "string" && raw.brand_color.trim() ? raw.brand_color.trim() : null;
  if (color && !/^#[0-9a-fA-F]{6}$/.test(color)) return { ok: false, message: "The brand colour is a hex value such as #1F6FEB." };
  const website = raw.brand_website ? httpUrl(raw.brand_website) : null;
  if (raw.brand_website && !website) return { ok: false, message: "The website is a full address starting with https://." };
  const logo = raw.logo_url ? httpUrl(raw.logo_url, true) : null;
  if (raw.logo_url && !logo) return { ok: false, message: "The logo is an image address starting with https://." };
  return { ok: true, value: { niches: unique, city, country, radius_miles: radius, brand_name: brandName, brand_color: color, brand_website: website, logo_url: logo } };
}

export async function saveSetup(workspaceId: string, setup: PitchSetup): Promise<boolean> {
  const { data } = await dbAdmin().from("pitch_plans").update({ ...setup, updated_at: new Date().toISOString() }).eq("workspace_id", workspaceId).select("workspace_id");
  return (data ?? []).length > 0;
}

export const setupComplete = (p: PitchPlanRow) => p.niches.length > 0 && !!p.city && !!p.brand_name;

/** No run holds the plan right now. */
export const planIsIdle = (p: PitchPlanRow, now = Date.now()) => !p.lease_until || new Date(p.lease_until).getTime() < now;

/** The agency names a business for one of the month's reports. */
export async function addNamedSlot(workspaceId: string, input: { name: string; city: string; niche?: string }): Promise<{ ok: true; slotId: string } | { ok: false; status: number; message: string }> {
  const plan = await getPitchPlan(workspaceId);
  if (!plan || plan.status !== "active") return { ok: false, status: 403, message: "This needs an active pitch plan." };
  if (!setupComplete(plan)) return { ok: false, status: 409, message: "Finish the setup first: your niches, city and agency name." };
  if (plan.source === "stripe" && new Date(plan.period_end) <= new Date()) return { ok: false, status: 409, message: "This month has ended. New reports open as soon as the renewal payment comes through." };
  const name = input.name.trim();
  const city = input.city.trim();
  if (name.length < 2 || name.length > 120 || city.length < 2 || city.length > 120) return { ok: false, status: 400, message: "Enter the business name and its city." };
  const niche = input.niche && plan.niches.includes(input.niche) ? input.niche : plan.niches[0];
  const slots = await periodSlots(workspaceId, plan.period_start);
  if (available({ reportsPerMonth: plan.reports_per_month, rollover: plan.rollover, used: usedOf(slots) }) <= 0) {
    return { ok: false, status: 409, message: "This month's reports are all used. Unused reports roll over; new ones open when the month renews." };
  }
  const { data, error } = await dbAdmin().from("pitch_slots").insert({ workspace_id: workspaceId, period_start: plan.period_start, kind: "named", status: "queued", niche, named: { name, city } }).select("id").single<{ id: string }>();
  if (error || !data) return { ok: false, status: 500, message: "The report could not be added. Nothing was charged." };
  return { ok: true, slotId: data.id };
}

// ───────────────────────── one run ─────────────────────────

export interface RunResult {
  ran: boolean;
  /** Something changed: a candidate screened, a slot opened, built or delivered. */
  progressed: boolean;
  /** Work is left that only more time can do (screening or named reports still queued). */
  more: boolean;
}

/** Moves one plan forward as far as `budgetMs` allows. Safe to call from several places: only one run holds the plan. */
export async function runPitchPlan(workspaceId: string, budgetMs = 200_000, now = new Date()): Promise<RunResult> {
  const admin = dbAdmin();
  const claimed = await claimPlan(workspaceId, budgetMs);
  if (!claimed) return { ran: false, progressed: false, more: false };
  const deadline = Date.now() + budgetMs;
  let progressed = false;
  try {
    const plan = await rollPeriod(claimed, now);
    if (!setupComplete(plan)) return { ran: true, progressed: false, more: false };

    // 1. Reports being built: deliver the finished ones, continue the rest.
    const { data: buildingRows } = await admin.from("pitch_slots").select("*").eq("workspace_id", workspaceId).eq("status", "building");
    for (const slot of (buildingRows ?? []) as PitchSlotRow[]) {
      if (await settleSlot(slot, plan)) progressed = true;
    }

    // 2. Open today's automatic reports: a few a day, never more than the month has left.
    const slots = await periodSlots(workspaceId, plan.period_start);
    const open = available({ reportsPerMonth: plan.reports_per_month, rollover: plan.rollover, used: usedOf(slots) });
    const midnight = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())).toISOString();
    const startedToday = slots.filter((s) => s.kind === "auto" && s.created_at >= midnight).length;
    // A subscription's next month opens only once Stripe confirms the payment (lib/pitch/subscription);
    // until then the reports already started finish, and no new one opens.
    const paidUp = plan.source !== "stripe" || new Date(plan.period_end) > now;
    const toOpen = paidUp ? Math.max(0, Math.min(open, perDay(plan.reports_per_month) - startedToday)) : 0;
    if (toOpen > 0) {
      const autoSoFar = slots.filter((s) => s.kind === "auto").length;
      const rows = Array.from({ length: toOpen }, (_, i) => ({ workspace_id: workspaceId, period_start: plan.period_start, kind: "auto", status: "screening", niche: plan.niches[(autoSoFar + i) % plan.niches.length] }));
      await admin.from("pitch_slots").insert(rows);
      progressed = true;
    }

    // 3. Named reports, then screening, a few at a time.
    const { data: work } = await admin.from("pitch_slots").select("*").eq("workspace_id", workspaceId).in("status", ["queued", "screening"]).order("created_at");
    const queue = (work ?? []) as PitchSlotRow[];
    const ctx = await screeningContext(plan);
    let i = 0;
    const worker = async () => {
      while (i < queue.length && Date.now() < deadline - 45_000) {
        const slot = queue[i++];
        const moved = slot.kind === "named" ? await buildNamed(slot, plan) : await screenSlot(slot, plan, ctx, deadline);
        if (moved) progressed = true;
      }
    };
    await Promise.all([worker(), worker(), worker()]);

    // 4. Reports that went to build in this run: give them the time that is left.
    const { data: fresh } = await admin.from("pitch_slots").select("*").eq("workspace_id", workspaceId).eq("status", "building");
    for (const slot of (fresh ?? []) as PitchSlotRow[]) {
      if (Date.now() > deadline - 20_000) break;
      if (slot.batch_id) await processBatch(slot.batch_id, Math.min(150_000, deadline - Date.now() - 10_000)).catch(() => undefined);
      if (await settleSlot({ ...slot, status: "building" }, plan)) progressed = true;
    }

    const { count } = await admin.from("pitch_slots").select("id", { count: "exact", head: true }).eq("workspace_id", workspaceId).in("status", ["queued", "screening"]);
    return { ran: true, progressed, more: (count ?? 0) > 0 };
  } finally {
    await admin.from("pitch_plans").update({ lease_until: null }).eq("workspace_id", workspaceId);
  }
}

/**
 * Takes the plan's lease when no run holds it: free, or expired. Two conditional updates with one filter
 * each (an `or` filter on an update is refused by the Data API); only one caller can win either.
 */
async function claimPlan(workspaceId: string, budgetMs: number): Promise<PitchPlanRow | null> {
  const admin = dbAdmin();
  const lease = { lease_until: new Date(Date.now() + budgetMs + 60_000).toISOString() };
  const free = await admin.from("pitch_plans").update(lease).eq("workspace_id", workspaceId).eq("status", "active").is("lease_until", null).select("*").maybeSingle<PitchPlanRow>();
  if (free.data) return free.data;
  const expired = await admin.from("pitch_plans").update(lease).eq("workspace_id", workspaceId).eq("status", "active").lt("lease_until", new Date().toISOString()).select("*").maybeSingle<PitchPlanRow>();
  return expired.data ?? null;
}

/** A month ended: carry the unused reports into the next one (one month only). Operator plans renew by the calendar; subscriptions by Stripe (slice B). */
async function rollPeriod(plan: PitchPlanRow, now: Date): Promise<PitchPlanRow> {
  if (plan.source !== "admin" || new Date(plan.period_end) > now) return plan;
  let p = { ...plan };
  while (new Date(p.period_end) <= now) {
    const used = usedOf(await periodSlots(p.workspace_id, p.period_start));
    const rollover = rolloverAfter({ reportsPerMonth: p.reports_per_month, rollover: p.rollover, used });
    const start = new Date(p.period_end);
    p = { ...p, period_start: start.toISOString(), period_end: addMonth(start).toISOString(), rollover };
  }
  await dbAdmin().from("pitch_plans").update({ period_start: p.period_start, period_end: p.period_end, rollover: p.rollover, updated_at: now.toISOString() }).eq("workspace_id", p.workspace_id);
  return p;
}

// ───────────────────────── screening ─────────────────────────

interface ScreeningContext {
  screenHigh: number;
  reportHigh: number;
  /** Businesses not to screen: screened for this agency before (passed ever, or in the last 90 days), or already in its own list. */
  skip: Set<string>;
  pools: Map<string, Candidate[]>;
}

async function screeningContext(plan: PitchPlanRow): Promise<ScreeningContext> {
  const admin = dbAdmin();
  const creds = await resolveCredentials(plan.workspace_id, "plan");
  const engines = ENGINES.filter((e) => !!creds[e]);
  const [{ data: screened }, { data: own }] = await Promise.all([
    admin.from("pitch_screened").select("cid, passed, screened_at").eq("workspace_id", plan.workspace_id),
    admin.from("businesses").select("cid").eq("workspace_id", plan.workspace_id).not("cid", "is", null),
  ]);
  const skip = new Set<string>();
  for (const r of (screened ?? []) as { cid: string; passed: boolean; screened_at: string }[]) {
    if (r.passed || Date.now() - new Date(r.screened_at).getTime() < RESCREEN_AFTER_MS) skip.add(r.cid);
  }
  for (const r of (own ?? []) as { cid: string }[]) skip.add(r.cid);
  return { screenHigh: await screenUpperBoundUsd([...engines]), reportHigh: await reportUpperBoundUsd([...engines]), skip, pools: new Map() };
}

/** The search results for a niche: kept a week on the plan, then searched again. */
async function candidatePool(plan: PitchPlanRow, niche: string, ctx: ScreeningContext): Promise<Candidate[]> {
  const cached = ctx.pools.get(niche);
  if (cached) return cached;
  const stored = plan.candidates?.[niche];
  let items = stored && Date.now() - new Date(stored.fetched_at).getTime() < CANDIDATES_FRESH_MS ? stored.items : null;
  if (!items) {
    const r = await discover({ workspaceId: plan.workspace_id, funding: "plan", niche, city: plan.city!, country: plan.country });
    await logHouseSpend("plan", null, { dataforseo: r.costUsd }, { workspaceId: plan.workspace_id, ref: `pitch_search:${plan.workspace_id}` });
    items = r.candidates;
    plan.candidates = { ...(plan.candidates ?? {}), [niche]: { fetched_at: new Date().toISOString(), items } };
    await dbAdmin().from("pitch_plans").update({ candidates: plan.candidates }).eq("workspace_id", plan.workspace_id);
  }
  ctx.pools.set(niche, items);
  return items;
}

/** The next solid business not yet screened for this agency, reserved so a parallel slot cannot take it too. */
async function nextCandidate(plan: PitchPlanRow, slot: PitchSlotRow, ctx: ScreeningContext): Promise<Candidate | null> {
  const pool = await candidatePool(plan, slot.niche, ctx);
  for (const c of pool) {
    if (!isSolid(c) || ctx.skip.has(c.cid!) || c.lat == null || c.lng == null) continue;
    ctx.skip.add(c.cid!);
    const { error } = await dbAdmin().from("pitch_screened").insert({ workspace_id: plan.workspace_id, cid: c.cid, passed: false, slot_id: slot.id });
    if (error) continue; // screened meanwhile (another run): take the next one
    return c;
  }
  return null;
}

/** Screen businesses for one automatic report until one passes, the pool runs out, or the report's cost cap would be passed. */
async function screenSlot(slot: PitchSlotRow, plan: PitchPlanRow, ctx: ScreeningContext, deadline: number): Promise<boolean> {
  const admin = dbAdmin();
  let spent = Number(slot.spent_usd);
  let moved = false;
  const save = (patch: Partial<PitchSlotRow>) => admin.from("pitch_slots").update(patch).eq("id", slot.id);
  while (Date.now() < deadline - 45_000) {
    if (spent + ctx.screenHigh + ctx.reportHigh > PITCH_SLOT_CAP_USD) {
      await save({ status: "unfilled", note: "No business with a visible gap was found within this report's cost cap. The report stays available." });
      return true;
    }
    const c = await nextCandidate(plan, slot, ctx);
    if (!c) {
      await save({ status: "unfilled", note: `Every listed ${slot.niche} in ${plan.city} has been screened. Add a service, widen the area, or name a business: the report stays available.` });
      return true;
    }
    const r = await screenCandidate({ slotId: slot.id, candidate: c, niche: slot.niche, radiusMiles: Number(plan.radius_miles), budgetMs: Math.min(150_000, deadline - Date.now() - 20_000) });
    spent += r.costUsd;
    slot.screened += 1;
    slot.scan_ids = [...slot.scan_ids, ...r.scanIds];
    moved = true;
    await admin.from("pitch_screened").update({ passed: r.verdict.passed, screened_at: new Date().toISOString() }).eq("workspace_id", plan.workspace_id).eq("cid", c.cid);
    if (r.verdict.passed) {
      const batchId = await createPlanBatch({ workspaceId: plan.workspace_id, niche: slot.niche, city: plan.city, country: plan.country, candidate: c, radiusMiles: Number(plan.radius_miles), mode: "search" });
      await save({ status: "building", business: c, gap: { verdict: r.verdict, evidence: r.evidence }, batch_id: batchId, screened: slot.screened, scan_ids: slot.scan_ids, spent_usd: spent, note: null });
      return true;
    }
    await save({ screened: slot.screened, scan_ids: slot.scan_ids, spent_usd: spent });
  }
  return moved;
}

/** A business the agency named: find its listing, then build the report directly (no screen). */
async function buildNamed(slot: PitchSlotRow, plan: PitchPlanRow): Promise<boolean> {
  const admin = dbAdmin();
  const named = slot.named!;
  const r = await resolveRows({ workspaceId: plan.workspace_id, funding: "plan", rows: [{ name: named.name, city: named.city, address: "", region: "", country: "", website: "", phone: "", place_id: "" }], country: plan.country });
  if (r.costUsd > 0) await logHouseSpend("plan", null, { dataforseo: r.costUsd }, { workspaceId: plan.workspace_id, ref: slotRef(slot.id) });
  const spent = Number(slot.spent_usd) + r.costUsd;
  const c = r.resolved[0];
  if (!c || c.lat == null || c.lng == null) {
    await admin.from("pitch_slots").update({ status: "failed", spent_usd: spent, refs: [...slot.refs, slotRef(slot.id)], note: `“${named.name}” in ${named.city} was not found on Google Maps. Check the name and city; the report stays available.` }).eq("id", slot.id);
    return true;
  }
  const batchId = await createPlanBatch({ workspaceId: plan.workspace_id, niche: slot.niche, city: named.city, country: plan.country, candidate: c, radiusMiles: Number(plan.radius_miles), mode: "csv" });
  await admin.from("pitch_slots").update({ status: "building", business: c, batch_id: batchId, spent_usd: spent, refs: [...slot.refs, slotRef(slot.id)] }).eq("id", slot.id);
  return true;
}

// ───────────────────────── delivery ─────────────────────────

/** The brand stamped on a delivered report (read back through lib/reports conciergeBrand, which validates it again). */
export const brandOverrideOf = (plan: PitchPlanRow) => ({ name: plan.brand_name, color: plan.brand_color, website: plan.brand_website, logo_url: plan.logo_url });

/** A report being built: deliver it when its batch is done, release the slot when it failed. Returns true when the slot changed. */
async function settleSlot(slot: PitchSlotRow, plan: PitchPlanRow): Promise<boolean> {
  if (slot.status !== "building" || !slot.batch_id) return false;
  const admin = dbAdmin();
  const { data: batch } = await admin.from("prospect_batches").select("status, rows").eq("id", slot.batch_id).maybeSingle<{ status: string; rows: BatchRow[] }>();
  const row = batch?.rows?.[0];
  if (!batch || !row) return false;
  if (row.status === "failed" || batch.status === "failed") {
    await admin.from("pitch_slots").update({ status: "failed", note: "This report did not complete. Nothing was used: the report stays available." }).eq("id", slot.id).eq("status", "building");
    return true;
  }
  if (row.status !== "done" || !row.report_slug) return false;

  // The report's own spend: its two scans and its quick audit.
  const scanIds = [row.maps_scan_id, row.ai_scan_id].filter((x): x is string => !!x);
  const [{ data: byScan }, { data: byRef }] = await Promise.all([
    scanIds.length ? admin.from("spend_log").select("usd").in("scan_id", scanIds) : Promise.resolve({ data: [] }),
    row.audit_id ? admin.from("spend_log").select("usd").eq("ref", `audit:${row.audit_id}`) : Promise.resolve({ data: [] }),
  ]);
  const reportUsd = [...((byScan ?? []) as { usd: number }[]), ...((byRef ?? []) as { usd: number }[])].reduce((s, r) => s + Number(r.usd), 0);

  // Stamp the agency's brand on this link: it keeps it even if the plan ends later.
  const { data: rep } = await admin.from("reports").select("id, data").eq("share_slug", row.report_slug).eq("workspace_id", plan.workspace_id).maybeSingle<{ id: string; data: Record<string, unknown> | null }>();
  if (rep) await admin.from("reports").update({ data: { ...(rep.data ?? {}), brand_override: brandOverrideOf(plan), pitch_slot: slot.id } }).eq("id", rep.id);

  const { data: moved } = await admin.from("pitch_slots").update({
    status: "delivered", report_slug: row.report_slug, delivered_at: new Date().toISOString(), spent_usd: Number(slot.spent_usd) + reportUsd,
  }).eq("id", slot.id).eq("status", "building").select("id");
  return (moved ?? []).length > 0;
}

/** Called when a plan batch finishes (lib/prospects/batch): deliver its report right away. */
export async function settleSlotsOfBatch(batchId: string): Promise<void> {
  const admin = dbAdmin();
  const { data } = await admin.from("pitch_slots").select("*").eq("batch_id", batchId).eq("status", "building");
  for (const slot of (data ?? []) as PitchSlotRow[]) {
    const plan = await getPitchPlan(slot.workspace_id);
    if (plan) await settleSlot(slot, plan);
  }
}

// ───────────────────────── scheduling ─────────────────────────

/** Active plans with no run holding them (the daily cron starts each in its own run). */
export async function findActivePlans(limit = 50): Promise<string[]> {
  const now = new Date().toISOString();
  const { data } = await dbAdmin().from("pitch_plans").select("workspace_id").eq("status", "active").or(`lease_until.is.null,lease_until.lt.${now}`).limit(limit);
  return ((data ?? []) as { workspace_id: string }[]).map((r) => r.workspace_id);
}

/** At most this many runs follow each other on their own in one chain (a page view or the next day's cron starts a new one). */
export const MAX_CHAIN = 12;

/**
 * Starts a run in a new function invocation (/api/cron/pitch), so a plan keeps moving while its
 * reports are screened, without waiting for a page view or the next day's cron. Waits only for the
 * route to accept, never for the run. Does nothing outside https (local and tests).
 */
export async function chainPitchRun(workspaceId: string, depth: number): Promise<boolean> {
  if (!cronEnv.isConfigured() || depth >= MAX_CHAIN || !publicEnv.siteUrl.startsWith("https://")) return false;
  const secret = cronEnv.get().CRON_SECRET;
  try {
    const r = await fetch(`${publicEnv.siteUrl}/api/cron/pitch?workspace=${encodeURIComponent(workspaceId)}&depth=${depth + 1}`, {
      method: "POST", headers: { authorization: `Bearer ${secret}` }, signal: AbortSignal.timeout(8_000),
    });
    return r.status === 202;
  } catch {
    return false;
  }
}

export { isPitchTier };
