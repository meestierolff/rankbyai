import "server-only";
import { estimateScan } from "@/lib/cost-guard";
import { dbAdmin } from "@/lib/db/clients";
import { resolveCredentials } from "@/lib/keys";
import { DATAFORSEO_BUSINESS_INFO_PER_CALL, ENGINES, type Engine } from "@/lib/pricing-constants";
import type { Candidate } from "@/lib/prospects/batch";
import { createScan, processScan } from "@/lib/scans/engine";
import type { AiSampleRow } from "@/lib/scans/summary";
import { gapVerdict, type GapVerdict, type ScreenEvidence } from "./rules";
import { PITCH_SCREEN_WORKSPACE, SCREEN_LABEL_PREFIX } from "./screen-label";

export { PITCH_SCREEN_WORKSPACE, SCREEN_LABEL_PREFIX };

const SCREEN_MAPS = { kind: "maps" as const, grid: 3 as const, mode: "live" as const };

/** Upper bounds, from the same estimates the scans themselves are held to. */
export async function screenUpperBoundUsd(engines: Engine[]): Promise<number> {
  const maps = await estimateScan(SCREEN_MAPS);
  const ai = engines.length ? await estimateScan({ kind: "ai", grid: 1, engines }) : null;
  return maps.highUsd + (ai?.highUsd ?? 0);
}

/** A full prospect report (lib/prospects/batch): Maps 7×7 standard + AI 3×3 + quick audit, at its upper bound. */
export async function reportUpperBoundUsd(engines: Engine[]): Promise<number> {
  const maps = await estimateScan({ kind: "maps", grid: 7, mode: "standard" });
  const ai = engines.length ? await estimateScan({ kind: "ai", grid: 3, engines }) : null;
  return maps.highUsd + (ai?.highUsd ?? 0) + 4 * DATAFORSEO_BUSINESS_INFO_PER_CALL;
}

export interface ScreenResult {
  verdict: GapVerdict;
  evidence: ScreenEvidence;
  scanIds: string[];
  costUsd: number;
}

/**
 * Screens one candidate for a visible gap: a Google Maps 3×3 at the plan's radius (live), then one AI
 * point where Maps was weakest. Runs in the screening workspace on our keys (funding "plan").
 */
export async function screenCandidate(input: { slotId: string; candidate: Candidate; niche: string; radiusMiles: number; budgetMs: number }): Promise<ScreenResult> {
  const admin = dbAdmin();
  const c = input.candidate;
  const { data: biz, error } = await admin.from("businesses").insert({
    workspace_id: PITCH_SCREEN_WORKSPACE, name: c.name, cid: c.cid, place_id: c.place_id, address: c.address, city: c.city, region: c.region, country: c.country ?? "US",
    lat: c.lat, lng: c.lng, website: c.website, phone: c.phone, primary_category: c.category, rating: c.rating, reviews_count: c.reviews, source: "prospect",
  }).select("id").single<{ id: string }>();
  if (error || !biz) throw new Error("screen business insert failed");

  const label = `${SCREEN_LABEL_PREFIX}${input.slotId}`;
  const common = { workspaceId: PITCH_SCREEN_WORKSPACE, plan: "locked" as const, businessId: biz.id, keyword: input.niche, funding: "plan" as const, noCharge: true, confirm: true, label };
  const scanIds: string[] = [];
  const deadline = Date.now() + input.budgetMs;

  // 1. Google Maps 3×3 at the plan's radius: the eight outer points are "a few miles out".
  const maps = await createScan({ ...common, radiusMiles: input.radiusMiles, spec: SCREEN_MAPS });
  let mapsOuter: (number | null)[] = [];
  let weakest: { lat: number; lng: number } | null = null;
  if (maps.ok) {
    scanIds.push(maps.scanId);
    await processScan(maps.scanId, Math.max(10_000, Math.min(90_000, deadline - Date.now())));
    const { data } = await admin.from("scan_points").select("idx, lat, lng, rank, status").eq("scan_id", maps.scanId).order("idx");
    const pts = ((data ?? []) as { idx: number; lat: number; lng: number; rank: number | null; status: string }[]).filter((p) => p.idx !== 4 && p.status === "done");
    mapsOuter = pts.map((p) => p.rank);
    // Weakest outer point: not ranked first, then the worst rank.
    const sorted = [...pts].sort((a, b) => (b.rank ?? 99) - (a.rank ?? 99));
    weakest = sorted[0] ? { lat: sorted[0].lat, lng: sorted[0].lng } : null;
  }

  // 2. One AI point where Maps was weakest (or at the edge due north when Maps did not answer).
  const creds = await resolveCredentials(PITCH_SCREEN_WORKSPACE, "plan");
  const engines = ENGINES.filter((e) => !!creds[e]);
  let ai: ScreenEvidence["ai"] = null;
  const at = weakest ?? (c.lat != null && c.lng != null ? { lat: c.lat + input.radiusMiles / 69, lng: c.lng } : null);
  if (engines.length && at && Date.now() < deadline - 10_000) {
    const r = await createScan({ ...common, radiusMiles: input.radiusMiles, spec: { kind: "ai", grid: 1, engines: [...engines] }, center: at });
    if (r.ok) {
      scanIds.push(r.scanId);
      await processScan(r.scanId, Math.max(10_000, Math.min(150_000, deadline - Date.now())));
      const { data } = await admin.from("ai_samples").select("engine, status, mentioned, named_businesses").eq("scan_id", r.scanId);
      const samples = (data ?? []) as Pick<AiSampleRow, "engine" | "status" | "mentioned" | "named_businesses">[];
      const done = samples.filter((s) => s.status === "done");
      const others = new Map<string, number>();
      for (const s of done) for (const n of s.named_businesses ?? []) if (!n.you) others.set(n.name, (others.get(n.name) ?? 0) + 1);
      const instead = [...others.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
      if (done.length) ai = { answered: done.length, named: done.filter((s) => s.mentioned).length, engines: done.map((s) => s.engine), namedBy: done.filter((s) => s.mentioned).map((s) => s.engine), instead };
    }
  }

  const { data: costs } = scanIds.length ? await admin.from("scans").select("actual_cost_usd").in("id", scanIds) : { data: [] };
  const costUsd = ((costs ?? []) as { actual_cost_usd: number | null }[]).reduce((s, r) => s + Number(r.actual_cost_usd ?? 0), 0);
  const evidence: ScreenEvidence = { mapsOuter, ai };
  return { verdict: gapVerdict(evidence, input.radiusMiles), evidence, scanIds, costUsd };
}
