import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { admin, closePool, createTestUser, deleteTestUsers, resetData, sql, type TestUser } from "./helpers";
import type { MapsItem } from "@/lib/providers/dataforseo";

/**
 * Google Maps lookups widen where the close view shows fewer than 3 businesses (lib/scans/maps-zoom).
 * The vendor is mocked (no network); each grid point gets a scripted answer per zoom.
 */
type Script = "full" | "widen_to_11" | "widen_to_13" | "always_empty" | "error";
const vendor = vi.hoisted(() => ({
  /** "lat,lng" (6 decimals) → grid index, filled in after the scan is created. */
  idxAt: new Map<string, number>(),
  script: new Map<number, string>(),
  fallback: "full",
  calls: [] as { idx: number; zoom: number }[],
  postedTasks: 0,
}));
vi.mock("@/lib/keys", async (orig) => ({ ...(await orig<object>()), resolveCredentials: async () => ({ dataforseo: { login: "test", password: "test" } }) }));
vi.mock("@/lib/providers/dataforseo", async (orig) => {
  const real = await orig<typeof import("@/lib/providers/dataforseo")>();
  const { ProviderError } = await import("@/lib/providers/types");
  const item = (rank: number, name: string, cid: string): MapsItem => ({ rank, name, cid, placeId: null, domain: null, url: null, phone: null, address: null, city: null, region: null, country: "US", lat: null, lng: null, category: "Dentist", rating: 4.5, reviews: 10 });
  const list = (n: number, targetAt?: number) => Array.from({ length: n }, (_, i) => (i + 1 === targetAt ? item(i + 1, "Northgate Family Dental", "cid-target") : item(i + 1, `Other Dental ${i + 1}`, `cid-${i + 1}`)));
  /** Items for one lookup, or an error message ("No Search Results." = nothing in the view). */
  const answer = (idx: number, zoom: number): MapsItem[] | string => {
    vendor.calls.push({ idx, zoom });
    const s = (vendor.script.get(idx) ?? vendor.fallback) as Script;
    if (s === "error") return "Rate limited";
    if (s === "always_empty") return "No Search Results.";
    if (s === "widen_to_11") return zoom === 15 ? "No Search Results." : zoom === 13 ? list(2) : list(20, 7);
    if (s === "widen_to_13") return zoom === 15 ? list(1) : list(5);
    return list(20, idx === 4 ? 2 : undefined);
  };
  const idxOf = (lat: number, lng: number) => vendor.idxAt.get(`${lat.toFixed(6)},${lng.toFixed(6)}`) ?? -1;
  return {
    ...real,
    mapsLive: async (_c: unknown, spec: { lat?: number; lng?: number; zoom?: number }) => {
      const a = answer(idxOf(spec.lat!, spec.lng!), spec.zoom ?? 15);
      if (typeof a === "string") throw new ProviderError("dataforseo", "bad_request", a, 40102);
      return { items: a, costUsd: 0.002 };
    },
    postMapsTasks: async (_c: unknown, specs: { lat: number; lng: number; zoom?: number; tag: string }[]) => {
      vendor.postedTasks += specs.length;
      return specs.map((s) => ({ tag: s.tag, taskId: `${idxOf(s.lat, s.lng)}@${s.zoom ?? 15}@${Math.random().toString(36).slice(2, 8)}`, costUsd: 0.0012 }));
    },
    getMapsTask: async (_c: unknown, taskId: string) => {
      const [idx, zoom] = taskId.split("@").map(Number);
      const a = answer(idx, zoom);
      return typeof a === "string" ? { ready: true, items: [], failed: a } : { ready: true, items: a };
    },
  };
});

const { createScan, processScan, ingestMapsTask, settleQueuedPoint } = await import("@/lib/scans/engine");
const { estimateScan } = await import("@/lib/cost-guard");

let u: TestUser;
let businessId = "";

async function newMapsScan(grid: 3 | 15, mode: "live" | "priority") {
  const r = await createScan({ workspaceId: u.workspaceId, plan: "locked", businessId, spec: { kind: "maps", grid, mode }, keyword: "dentist", radiusMiles: 10, funding: "credits", confirm: true });
  if (!r.ok) throw new Error(JSON.stringify(r));
  const pts = await sql<{ idx: number; lat: number; lng: number }>("select idx, lat, lng from public.scan_points where scan_id = $1", [r.scanId]);
  vendor.idxAt = new Map(pts.map((p) => [`${Number(p.lat).toFixed(6)},${Number(p.lng).toFixed(6)}`, p.idx]));
  return r.scanId;
}
const points = (scanId: string) =>
  sql<{ idx: number; status: string; rank: number | null; zoom: number | null; n: number; cost_usd: string | null; error: string | null }>(
    "select idx, status, rank, zoom, coalesce(jsonb_array_length(top), 0) as n, cost_usd, error from public.scan_points where scan_id = $1 order by idx", [scanId]);
const scanRow = async (scanId: string) => (await sql<{ status: string; error: string | null; summary: Record<string, unknown> }>("select status, error, summary from public.scans where id = $1", [scanId]))[0];
const ledger = async () => Number((await sql<{ s: string }>("select coalesce(sum(delta), 0) as s from public.credit_ledger where workspace_id = $1", [u.workspaceId]))[0].s);
const spent = async (scanId: string) => Number((await sql<{ s: string }>("select coalesce(sum(usd), 0) as s from public.spend_log where scan_id = $1", [scanId]))[0].s);

const SCRIPT_3x3: [number, Script][] = [[0, "widen_to_11"], [1, "widen_to_13"], [2, "always_empty"], [3, "error"]];

beforeAll(async () => {
  delete process.env.RANKBYAI_MOCK_PROVIDERS; // the real engine, with the vendor mocked above
  await resetData();
});
beforeEach(async () => {
  await resetData();
  u = await createTestUser("mapszoom");
  await sql("insert into public.credit_ledger (workspace_id, delta, reason) values ($1, 25, 'pack_purchase')", [u.workspaceId]);
  const { data, error } = await admin.from("businesses").insert({ workspace_id: u.workspaceId, name: "Northgate Family Dental", city: "Austin", country: "US", lat: 30.3172, lng: -97.7231, cid: "cid-target", primary_category: "Dentist", source: "search" }).select("id").single();
  if (error) throw error;
  businessId = data.id;
  vendor.script = new Map(SCRIPT_3x3);
  vendor.fallback = "full";
  vendor.calls = [];
  vendor.postedTasks = 0;
});
afterAll(async () => {
  await resetData();
  await deleteTestUsers();
  await closePool();
});

describe("Maps zoom fallback", () => {
  it("estimate: the upper bound is every point asked at all three zooms", async () => {
    const e = await estimateScan({ kind: "maps", grid: 3, mode: "live" });
    expect(e.totalUsd).toBeCloseTo(0.018, 6);
    expect(e.highUsd).toBeCloseTo(0.054, 6);
  });

  it("live: widens only where the close view shows fewer than 3 businesses, and stores each point's zoom", async () => {
    const scanId = await newMapsScan(3, "live");
    await processScan(scanId, 60_000);
    const p = await points(scanId);
    expect(p.find((x) => x.idx === 0)).toMatchObject({ status: "done", zoom: 11, rank: 7, n: 20 });
    expect(p.find((x) => x.idx === 1)).toMatchObject({ status: "done", zoom: 13, rank: null, n: 5 });
    expect(p.find((x) => x.idx === 2)).toMatchObject({ status: "done", zoom: 11, rank: null, n: 0 }); // nothing anywhere: a result, not a failure
    expect(p.find((x) => x.idx === 3)).toMatchObject({ status: "failed", error: "Rate limited" });
    expect(p.find((x) => x.idx === 4)).toMatchObject({ status: "done", zoom: 15, rank: 2, n: 20 });
    // A full close view is never asked again.
    expect(vendor.calls.filter((c) => c.idx === 4).map((c) => c.zoom)).toEqual([15]);
    expect(vendor.calls.filter((c) => c.idx === 0).map((c) => c.zoom)).toEqual([15, 13, 11]);

    const s = await scanRow(scanId);
    expect(s.status).toBe("partial");
    expect(s.error).toBeNull();
    expect(s.summary).toMatchObject({ points_done: 8, points_failed: 1, points_widened: 3, points_empty: 1 });
    expect(await ledger()).toBe(25 - 1); // 8 of 9 points: the credit is kept
    // Every lookup is logged: 4 single ones, 3 + 2 + 3 for the widened points, none for the error.
    expect(await spent(scanId)).toBeCloseTo(0.002 * 13, 6);
  });

  it("queued (pingback): a thin view is queued again at the next zoom, then stored", async () => {
    const scanId = await newMapsScan(3, "priority");
    await processScan(scanId, 1_000); // posts the tasks; results arrive by pingback below
    for (let round = 0; round < 5; round++) {
      const posted = await sql<{ idx: number; dfs_task_id: string }>("select idx, dfs_task_id from public.scan_points where scan_id = $1 and status = 'posted'", [scanId]);
      if (!posted.length) break;
      for (const p of posted) await ingestMapsTask(p.dfs_task_id, `${scanId}:${p.idx}`);
    }
    const p = await points(scanId);
    expect(p.find((x) => x.idx === 0)).toMatchObject({ status: "done", zoom: 11, rank: 7 });
    expect(p.find((x) => x.idx === 1)).toMatchObject({ status: "done", zoom: 13, n: 5 });
    expect(p.find((x) => x.idx === 2)).toMatchObject({ status: "done", zoom: 11, n: 0 });
    expect(p.find((x) => x.idx === 3)).toMatchObject({ status: "failed" });
    expect(p.find((x) => x.idx === 4)).toMatchObject({ status: "done", zoom: 15, rank: 2 });
    expect(Number(p.find((x) => x.idx === 0)!.cost_usd)).toBeCloseTo(0.0012 * 3, 6);
    const s = await scanRow(scanId);
    expect(s.status).toBe("partial");
    expect(s.summary).toMatchObject({ points_widened: 3, points_empty: 1 });
    // 9 tasks posted at first, then 5 wider ones (2 + 1 + 2), all logged as house spend.
    expect(await spent(scanId)).toBeCloseTo(0.0012 * 14, 6);
  });

  it("a stale settle (the polling loop after a pingback) changes nothing and queues nothing", async () => {
    const scanId = await newMapsScan(3, "priority");
    await processScan(scanId, 1_000);
    type Row = { idx: number; lat: number; lng: number; zoom: number | null; cost_usd: number | null; dfs_task_id: string };
    const stale = await sql<Row>("select idx, lat, lng, zoom, cost_usd, dfs_task_id from public.scan_points where scan_id = $1 and idx in (0, 4) order by idx", [scanId]);
    // The pingbacks arrive first: point 0 is queued again at 13z, point 4 is stored with its full list.
    for (const p of stale) await ingestMapsTask(p.dfs_task_id, `${scanId}:${p.idx}`);
    const before = await points(scanId);
    const posted = vendor.postedTasks;
    // Then the polling loop settles the same two answers from its old rows.
    const [scan] = await sql<Record<string, unknown>>("select * from public.scans where id = $1", [scanId]);
    const ctx = { dfs: { login: "test", password: "test" }, keyword: "dentist", country: "US", who: { name: "Northgate Family Dental", cid: "cid-target" } };
    const thin = await settleQueuedPoint(scan as never, { ...stale[0], cost_usd: Number(stale[0].cost_usd) }, { items: [] }, ctx);
    await settleQueuedPoint(scan as never, { ...stale[1], cost_usd: Number(stale[1].cost_usd) }, { items: [] }, ctx);
    expect(thin).toBe(0);
    expect(vendor.postedTasks).toBe(posted); // no second wider task
    expect(await points(scanId)).toEqual(before); // point 0 still waits on its 13z task; point 4 keeps its 20 results
    expect(before.find((x) => x.idx === 0)).toMatchObject({ status: "posted", zoom: 13 });
    expect(before.find((x) => x.idx === 4)).toMatchObject({ status: "done", zoom: 15, n: 20 });
  });

  it("house cap: wider views stop at the scan's cost cap", async () => {
    vendor.script = new Map();
    vendor.fallback = "always_empty";
    const scanId = await newMapsScan(15, "live"); // 225 points, 2 credits: cap $0.60, base $0.45
    await processScan(scanId, 120_000);
    const p = await points(scanId);
    expect(p.every((x) => x.status === "done" && x.n === 0)).toBe(true);
    const cost = p.reduce((sum, x) => sum + Number(x.cost_usd ?? 0), 0);
    expect(cost).toBeLessThanOrEqual(0.6 + 1e-9);
    expect(vendor.calls.length).toBe(225 + 75); // room for exactly 75 wider lookups
    expect(await spent(scanId)).toBeCloseTo(cost, 6);
  });

  it("a scan that finds nothing tells a pack buyer it was not charged, not to check API keys", async () => {
    vendor.script = new Map();
    vendor.fallback = "error";
    const scanId = await newMapsScan(3, "live");
    await processScan(scanId, 60_000);
    const s = await scanRow(scanId);
    expect(s.status).toBe("failed");
    expect(s.error).toBe("No point returned results. Nothing was charged; try again in a few minutes.");
    expect(await ledger()).toBe(25); // the credit came back
  });
});
