import { describe, expect, it } from "vitest";
import { addMonth, available, gapVerdict, isSolid, perDay, PITCH_TIERS, rolloverAfter } from "@/lib/pitch/rules";

describe("pitch plan rules", () => {
  it("tiers are the approved prices", () => {
    expect(PITCH_TIERS.pitch_10).toMatchObject({ reports: 10, priceUsd: 49 });
    expect(PITCH_TIERS.pitch_30).toMatchObject({ reports: 30, priceUsd: 99 });
  });
  it("a month's reports arrive over about five days", () => {
    expect(perDay(10)).toBe(2);
    expect(perDay(30)).toBe(6);
    expect(perDay(1)).toBe(1);
  });
  it("open reports and rollover", () => {
    expect(available({ reportsPerMonth: 10, rollover: 3, used: 4 })).toBe(9);
    expect(available({ reportsPerMonth: 10, rollover: 0, used: 12 })).toBe(0);
    expect(rolloverAfter({ reportsPerMonth: 30, rollover: 0, used: 30 })).toBe(0);
  });
  it("addMonth keeps the day, or the last day of a shorter month", () => {
    expect(addMonth(new Date("2026-01-31T10:00:00Z")).toISOString()).toBe("2026-02-28T10:00:00.000Z");
    expect(addMonth(new Date("2028-01-31T10:00:00Z")).toISOString()).toBe("2028-02-29T10:00:00.000Z");
    expect(addMonth(new Date("2026-11-29T07:00:00Z")).toISOString()).toBe("2026-12-29T07:00:00.000Z");
    expect(addMonth(new Date("2026-12-15T00:00:00Z")).toISOString()).toBe("2027-01-15T00:00:00.000Z");
  });
  it("a solid business: rated 4.0+, 10+ reviews, a website and a listing id", () => {
    const c = { rating: 4.4, reviews: 25, website: "https://x.example", cid: "1" };
    expect(isSolid(c)).toBe(true);
    expect(isSolid({ ...c, rating: 3.9 })).toBe(false);
    expect(isSolid({ ...c, reviews: 9 })).toBe(false);
    expect(isSolid({ ...c, website: null })).toBe(false);
  });
  it("gap: out of the Maps top 3 at 3+ outer points, or named by at most 1 assistant", () => {
    expect(gapVerdict({ mapsOuter: [1, 2, 4, 1, 1, 9, 1, null], ai: null }, 10)).toMatchObject({ maps: true, passed: true, mapsOuterMisses: 3 });
    expect(gapVerdict({ mapsOuter: [1, 2, 4, 1, 1, 2, 1, 3], ai: { answered: 3, named: 3, engines: [], namedBy: [], instead: null } }, 10)).toMatchObject({ passed: false });
    expect(gapVerdict({ mapsOuter: [1, 1, 1, 1, 1, 1, 1, 1], ai: { answered: 3, named: 1, engines: [], namedBy: [], instead: "Rival" } }, 10)).toMatchObject({ ai: true, passed: true });
    // One assistant answering is not enough to call a gap.
    expect(gapVerdict({ mapsOuter: [], ai: { answered: 1, named: 0, engines: [], namedBy: [], instead: null } }, 10).passed).toBe(false);
    expect(gapVerdict({ mapsOuter: [5, 5, 5, 5, 5, 5, 5, 5], ai: { answered: 3, named: 0, engines: [], namedBy: [], instead: "Rival Dental" } }, 15).summary)
      .toBe("Out of the Google Maps top 3 at 8 of 8 points 15 miles out; named by 0 of 3 AI assistants at the weakest of those points, which named Rival Dental instead.");
  });
});
