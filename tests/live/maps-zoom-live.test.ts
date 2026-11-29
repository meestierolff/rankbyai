import { appendFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { resolveCredentials } from "@/lib/keys";
import { mapsLive, type MapsItem } from "@/lib/providers/dataforseo";

/**
 * REAL vendor calls (DataForSEO house login from .env.local). Skipped unless LIVE_DFS=1.
 * Why: wide grids came back "No Search Results" at many points (production 15-mile 15×15 for
 * "seo agency" around Taylor Mill, KY: 114 of 225). Lookups ask Google Maps at zoom 15 with
 * search_places off, which only searches the visible area.
 *
 *   LIVE_SET=empty    four of those empty points at 15z (off and on), 13z, 11z: 16 lookups, about $0.03
 *   LIVE_SET=control  five points that DO return results at 15z, 14z, 13z, 12z: 20 lookups, about $0.04
 *
 * Results of both runs (29 Nov 2026) are summarised in docs/vendor-api-notes.md.
 */
const live = process.env.LIVE_DFS === "1";
const set = process.env.LIVE_SET ?? "empty";
/** Also written to this file when set (the default reporter can hide console output). */
const out = (line: string) => {
  console.log(line);
  if (process.env.LIVE_OUT) appendFileSync(process.env.LIVE_OUT, line + "\n");
};

type Point = { label: string; keyword: string; target?: string; lat: number; lng: number };
const TAYLOR_MILL = { keyword: "seo agency", target: "Ambition Business Solutions" };
const SETS: Record<string, { points: Point[]; variants: { name: string; zoom: number; searchPlaces: boolean }[] }> = {
  empty: {
    points: [
      { ...TAYLOR_MILL, label: "2.1 mi east (row 7, col 8)", lat: 39.009879, lng: -84.45806 },
      { ...TAYLOR_MILL, label: "west Cincinnati (row 3, col 3)", lat: 39.134103, lng: -84.657895 },
      { ...TAYLOR_MILL, label: "15 mi west (row 7, col 0)", lat: 39.009879, lng: -84.777796 },
      { ...TAYLOR_MILL, label: "15 mi south (row 14, col 7)", lat: 38.792488, lng: -84.498027 },
    ],
    variants: [
      { name: "15z, search_places off (current)", zoom: 15, searchPlaces: false },
      { name: "13z, search_places off", zoom: 13, searchPlaces: false },
      { name: "11z, search_places off", zoom: 11, searchPlaces: false },
      { name: "15z, search_places on", zoom: 15, searchPlaces: true },
    ],
  },
  control: {
    points: [
      { ...TAYLOR_MILL, label: "pin (row 7, col 7)", lat: 39.009879, lng: -84.498027 },
      { ...TAYLOR_MILL, label: "15 mi NW corner (row 0, col 0)", lat: 39.227271, lng: -84.777796 },
      { ...TAYLOR_MILL, label: "15 mi NE corner (row 0, col 14)", lat: 39.227271, lng: -84.218258 },
      { label: "dentist, 10 mi north of downtown Austin", keyword: "dentist", lat: 30.4119, lng: -97.7431 },
      { label: "dermatologist, 10 mi east of downtown Austin", keyword: "dermatologist", lat: 30.2672, lng: -97.5761 },
    ],
    variants: [15, 14, 13, 12].map((zoom) => ({ name: `${zoom}z`, zoom, searchPlaces: false })),
  },
};

const miles = (a: { lat: number; lng: number }, b: { lat: number; lng: number }) => {
  const r = 3958.8, rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad, dLng = (b.lng - a.lng) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * r * Math.asin(Math.sqrt(h));
};
const key = (i: MapsItem) => i.cid ?? i.name.toLowerCase();
/** Share of the first list's top `n` that is also in the second list's top `n`. */
const overlap = (a: MapsItem[], b: MapsItem[], n: number) => {
  const top = new Set(b.slice(0, n).map(key));
  const first = a.slice(0, n);
  return first.length ? first.filter((i) => top.has(key(i))).length / first.length : 0;
};

describe.skipIf(!live)(`Maps zoom at wide-grid points (${set}), real calls`, () => {
  it("compares the current lookup with wider views", async () => {
    delete process.env.RANKBYAI_MOCK_PROVIDERS;
    const creds = await resolveCredentials(null, "credits");
    expect(creds.dataforseo).toBeTruthy();
    const { points, variants } = SETS[set];
    let spent = 0;
    for (const p of points) {
      let base: MapsItem[] | null = null;
      for (const v of variants) {
        try {
          const r = await mapsLive(creds.dataforseo!, { keyword: p.keyword, lat: p.lat, lng: p.lng, zoom: v.zoom, searchPlaces: v.searchPlaces, country: "US" });
          spent += r.costUsd;
          base ??= r.items;
          const near = r.items.filter((i) => i.lat != null && i.lng != null).map((i) => miles(p, { lat: i.lat!, lng: i.lng! })).sort((a, b) => a - b);
          const target = p.target ? r.items.find((i) => i.name.toLowerCase().includes(p.target!.toLowerCase())) : undefined;
          out(`[live] ${p.label} | ${v.name}: ${r.items.length} results, nearest ${near.length ? near[0].toFixed(1) : "-"} mi, median ${near.length ? near[Math.floor(near.length / 2)].toFixed(1) : "-"} mi${p.target ? `, target ${target ? `#${target.rank}` : "not in list"}` : ""}, top-3 same as first view ${Math.round(overlap(r.items, base, 3) * 100)}%, top-10 ${Math.round(overlap(r.items, base, 10) * 100)}%, top: ${r.items.slice(0, 3).map((i) => i.name).join(" | ")}`);
        } catch (e) {
          spent += 0.002;
          out(`[live] ${p.label} | ${v.name}: ERROR ${e instanceof Error ? e.message : String(e)}`);
        }
      }
    }
    out(`[live] spent about $${spent.toFixed(4)}`);
    expect(spent).toBeLessThan(0.1);
  }, 300_000);
});
