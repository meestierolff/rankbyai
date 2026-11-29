import { appendFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { resolveCredentials } from "@/lib/keys";
import { mapsLive } from "@/lib/providers/dataforseo";

/**
 * REAL vendor calls (DataForSEO house login from .env.local). Skipped unless LIVE_DFS=1.
 * Why: wide grids came back "No Search Results" at many points (production 15-mile 15×15 for
 * "seo agency" around Taylor Mill, KY: 114 of 225). Lookups ask Google Maps at zoom 15 with
 * search_places off, which only searches the visible area. This compares that with wider views at
 * four of those empty points. 16 live lookups at $0.002: about $0.03.
 */
const live = process.env.LIVE_DFS === "1";
/** Also written to this file when set (the default reporter can hide console output). */
const out = (line: string) => {
  console.log(line);
  if (process.env.LIVE_OUT) appendFileSync(process.env.LIVE_OUT, line + "\n");
};
const KEYWORD = "seo agency";
const TARGET = "Ambition Business Solutions";
const POINTS = [
  { label: "2.1 mi east (row 7, col 8)", lat: 39.009879, lng: -84.45806 },
  { label: "west Cincinnati (row 3, col 3)", lat: 39.134103, lng: -84.657895 },
  { label: "15 mi west (row 7, col 0)", lat: 39.009879, lng: -84.777796 },
  { label: "15 mi south (row 14, col 7)", lat: 38.792488, lng: -84.498027 },
];
const VARIANTS = [
  { name: "15z, search_places off (current)", zoom: 15, searchPlaces: false },
  { name: "13z, search_places off", zoom: 13, searchPlaces: false },
  { name: "11z, search_places off", zoom: 11, searchPlaces: false },
  { name: "15z, search_places on", zoom: 15, searchPlaces: true },
];

const miles = (a: { lat: number; lng: number }, b: { lat: number; lng: number }) => {
  const r = 3958.8, rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad, dLng = (b.lng - a.lng) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * r * Math.asin(Math.sqrt(h));
};

describe.skipIf(!live)("Maps zoom at empty wide-grid points, real calls", () => {
  it("compares the current lookup with wider views", async () => {
    delete process.env.RANKBYAI_MOCK_PROVIDERS;
    const creds = await resolveCredentials(null, "credits");
    expect(creds.dataforseo).toBeTruthy();
    let spent = 0;
    for (const p of POINTS) {
      for (const v of VARIANTS) {
        try {
          const r = await mapsLive(creds.dataforseo!, { keyword: KEYWORD, lat: p.lat, lng: p.lng, zoom: v.zoom, searchPlaces: v.searchPlaces, country: "US" });
          spent += r.costUsd;
          const near = r.items.filter((i) => i.lat != null && i.lng != null).map((i) => miles(p, { lat: i.lat!, lng: i.lng! }));
          const target = r.items.find((i) => i.name.toLowerCase().includes(TARGET.toLowerCase()));
          out(`[live] ${p.label} | ${v.name}: ${r.items.length} results, nearest ${near.length ? Math.min(...near).toFixed(1) : "-"} mi, median ${near.length ? near.sort((a, b) => a - b)[Math.floor(near.length / 2)].toFixed(1) : "-"} mi, target ${target ? `#${target.rank}` : "not in list"}, top: ${r.items.slice(0, 3).map((i) => i.name).join(" | ")}`);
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
