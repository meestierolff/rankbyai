import { describe, expect, it } from "vitest";
import { compareMaps } from "@/lib/scans/compare";
import { isNoResults, MAPS_MIN_RESULTS, nextZoom, wasWidened } from "@/lib/scans/maps-zoom";
import { summarizeMaps, type MapsPointRow } from "@/lib/scans/summary";

describe("maps zoom rule", () => {
  it("widens 15 → 13 → 11 while the view holds fewer than 3 businesses", () => {
    expect(MAPS_MIN_RESULTS).toBe(3);
    expect(nextZoom(15, 0)).toBe(13);
    expect(nextZoom(15, 2)).toBe(13);
    expect(nextZoom(13, 1)).toBe(11);
    expect(nextZoom(11, 0)).toBeNull(); // widest: the result stands
    expect(nextZoom(null, 0)).toBe(13); // older points were asked at 15
  });
  it("never widens a view that already shows enough", () => {
    expect(nextZoom(15, 3)).toBeNull();
    expect(nextZoom(15, 20)).toBeNull();
    expect(nextZoom(13, 5)).toBeNull();
  });
  it("an unknown zoom is not widened", () => expect(nextZoom(12, 0)).toBeNull());
  it("reads DataForSEO's empty-area answer as a result", () => {
    expect(isNoResults("No Search Results.")).toBe(true);
    expect(isNoResults("Rate limited")).toBe(false);
    expect(isNoResults(null)).toBe(false);
  });
  it("wasWidened: only zooms below 15", () => {
    expect(wasWidened(13)).toBe(true);
    expect(wasWidened(15)).toBe(false);
    expect(wasWidened(null)).toBe(false);
  });
});

describe("compare across zooms", () => {
  it("a point asked at a different zoom in one scan is not compared one to one", () => {
    const before = [
      { idx: 0, status: "done", rank: 4, zoom: null },
      { idx: 1, status: "done", rank: 9, zoom: 15 },
      { idx: 2, status: "failed", rank: null, zoom: null },
    ];
    const after = [
      { idx: 0, status: "done", rank: 2, zoom: 15 }, // null and 15 are the same view
      { idx: 1, status: "done", rank: 1, zoom: 13 }, // wider view: not a "gain of 8"
      { idx: 2, status: "done", rank: 5, zoom: 13 },
    ];
    const c = compareMaps(before, after);
    expect(c.points.map((p) => p.delta)).toEqual([2, null, null]);
    expect(c.improved).toBe(1);
    expect(c.differentView).toBe(1);
  });
});

describe("maps summary counts", () => {
  it("counts widened points and points with no business at all", () => {
    const top = (n: number) => Array.from({ length: n }, (_, i) => ({ rank: i + 1, name: `Shop ${i + 1}` }));
    const rows: MapsPointRow[] = [
      { idx: 0, status: "done", rank: null, top: top(20), zoom: 15 },
      { idx: 1, status: "done", rank: null, top: top(5), zoom: 13 },
      { idx: 2, status: "done", rank: null, top: [], zoom: 11 },
      { idx: 3, status: "failed", rank: null, top: null, zoom: null },
    ];
    const s = summarizeMaps(rows, "Northgate Family Dental");
    expect(s).toMatchObject({ points: 4, points_done: 3, points_failed: 1, points_widened: 2, points_empty: 1 });
  });
});
