import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { VARIANTS } from "@/app/dev/report-preview/fixtures";
import { checkSummary } from "@/components/report/check-summary";
import { verdict } from "@/components/report/derive";
import { ReportBody } from "@/components/report/report-body";
import { FREE_CHECK_DEFAULT_RADIUS, FREE_CHECK_RADII, freeCheckRadius } from "@/lib/free-check-input";
import { appAccess, canRunWith, canUseApp } from "@/lib/plan-access";
import { vercelProps } from "@/lib/events";

const SITE = "https://rankbyai.live";

describe("what a workspace may run", () => {
  it("lifetime runs on its own keys or credits; a pack without lifetime runs on credits only", () => {
    expect(canRunWith("lifetime", "byok")).toBe(true);
    expect(canRunWith("lifetime", "credits")).toBe(true);
    expect(canRunWith("locked", "credits")).toBe(true);
    expect(canRunWith("locked", "byok")).toBe(false);
    expect(canRunWith("locked", "free")).toBe(true);
  });
  it("the app opens for lifetime or a credit balance, and offers own keys only with lifetime", () => {
    expect(canUseApp("locked", 0)).toBe(false);
    expect(appAccess("locked", 25)).toEqual({ locked: false, keysAllowed: false });
    expect(appAccess("locked", 0)).toEqual({ locked: true, keysAllowed: false });
    expect(appAccess("lifetime", 0)).toEqual({ locked: false, keysAllowed: true });
  });
});

describe("the free check's area", () => {
  it("defaults to a 10-mile service area and accepts only the offered radii", () => {
    expect(FREE_CHECK_DEFAULT_RADIUS).toBe(10);
    for (const r of FREE_CHECK_RADII) expect(freeCheckRadius(r)).toBe(r);
    for (const bad of [0, 1, 2, 7, 100, "abc", null, undefined]) expect(freeCheckRadius(bad)).toBe(10);
  });
});

describe("the free-check result on the homepage", () => {
  it("leads with the gap and lists who is named instead, never the business itself", () => {
    const view = VARIANTS.full.build();
    const s = checkSummary(view);
    expect(s.headline).toBe(verdict(view));
    expect(s.n).toBe(view.ai!.n);
    expect(s.cells).toHaveLength(view.ai!.n * view.ai!.n);
    expect(s.instead.every((r) => r.name !== view.business.name)).toBe(true);
    expect(s.instead.length).toBeLessThanOrEqual(3);
    expect(s.engines.every((e) => e.named <= e.answered)).toBe(true);
  });
});

describe("report footer", () => {
  it("offers the free check on RankbyAI-branded reports only; white-label reports stay clean", () => {
    const branded = renderToStaticMarkup(<ReportBody view={VARIANTS.full.build()} pdfHref={null} siteUrl={SITE} reportPath="/r/abcdefghijkl" />);
    expect(branded).toContain("Run this check for your own client");
    expect(branded).toContain(`${SITE}/#free-check`);
    const white = renderToStaticMarkup(<ReportBody view={VARIANTS["white-label"].build()} pdfHref={null} siteUrl={SITE} reportPath="/r/abcdefghijkl" />);
    expect(white).not.toContain("Run this check for your own client");
  });
});

describe("Vercel event properties", () => {
  it("never sends more than two (the Pro limit): plan first, then amount or campaign", () => {
    expect(vercelProps({ plan: "pack_25", amountCents: 1900, attribution: { utm_source: "x" } })).toEqual({ plan: "pack_25", amount_usd: 19 });
    expect(vercelProps({ attribution: { utm_source: "x" } })).toEqual({ utm_source: "x" });
    expect(Object.keys(vercelProps({ plan: "lifetime", attribution: { utm_source: "x" } }))).toHaveLength(2);
  });
});
