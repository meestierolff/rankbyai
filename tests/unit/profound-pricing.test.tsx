import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { FactTableView } from "@/components/marketing/seo-article";
import { PROFOUND_PRICING } from "@/lib/competitors";
import { buildOffer } from "@/lib/ladder";
import { faqLd } from "@/lib/seo";
import { seoPage, type Block, type Inline } from "@/lib/seo-pages";
import { STATIC_PAGES } from "@/lib/site-pages";

const PATH = "/blog/profound-pricing";
const page = seoPage(PATH)!;
const inlines = (b: Block): Inline[] => {
  if (typeof b === "string") return [b];
  if ("p" in b) return b.p;
  if ("list" in b) return b.list;
  if ("code" in b) return [b.code];
  return [b.table.caption, ...b.table.columns, ...b.table.rows.flat(2)];
};
const plain = (parts: Inline[]) => parts.map((x) => (typeof x === "string" ? x : x.text)).join("");
const textOf = () =>
  [page.title, page.description, page.h1, page.answer, page.entity?.("") ?? "", ...(page.facts ?? []).map(plain), ...page.sections.flatMap((s) => [s.h2, plain(s.body.flatMap(inlines))]),
    ...page.faqs.flatMap((f) => [f.q, f.a])].join("\n");
const words = (s: string) => s.trim().split(/\s+/).length;
const offer = (sold: number) => buildOffer(sold, { basePriceCents: 2900, stepCents: 1000, seatsPerStep: 5, closesAt: "2026-12-16T13:00:00.000Z" }, new Date("2026-12-05T12:00:00Z"));

describe("/blog/profound-pricing (refresh of 5 Dec 2026)", () => {
  it("keeps the URL and the sitemap entry, with the new title, meta and H1", () => {
    expect(page.title).toBe("Profound Pricing (Dec 2026): Custom Only, Old Plans Retired");
    expect(page.titleAbsolute).toBe(true);
    expect(page.h1).toBe("Profound pricing in December 2026: custom only");
    expect(page.description.length).toBeLessThanOrEqual(160);
    expect(STATIC_PAGES.filter((p) => p.path === PATH)).toEqual([{ path: PATH, title: page.h1, updated: page.updated, inLlms: true }]);
  });

  it("opens answer-first in 40 to 80 words", () => {
    expect(page.answer.startsWith("Profound does not publish a price.")).toBe(true);
    expect(words(page.answer)).toBeGreaterThanOrEqual(40);
    expect(words(page.answer)).toBeLessThanOrEqual(80);
  });

  it("keeps the existing H2s in order and adds the reconciliation section before the comparison", () => {
    expect(PROFOUND_PRICING.caption).toBe("Profound and RankbyAI: what is published");
    expect(page.sections.map((s) => s.h2)).toEqual([
      "What does Profound Enterprise include?",
      "How do you get a price?",
      "Why do other sites quote $99, $399 or $499?",
      "How does that compare with a tool you pay once for?",
    ]);
  });

  it("attributes $89 to ZeroRank only", () => {
    const table = page.sections[2].body.find((b): b is Extract<Block, { table: unknown }> => typeof b === "object" && "table" in b)!;
    const row = table.table.rows.find((r) => plain(r[0]) === "$89 a month")!;
    expect(plain(row[2])).toContain("ZeroRank's own");
    expect(plain(row[3])).toBe("Not a Profound figure");
    const others = textOf().split("\n").filter((line) => line.includes("$89") && !line.includes("ZeroRank"));
    expect(others).toEqual([]);
  });

  it("names RankbyAI's real drawbacks in the comparison table", () => {
    const row = PROFOUND_PRICING.rows.find((r) => r.label === "Real drawbacks")!;
    expect(row.cells[1]).toMatchObject({ text: expect.stringContaining("Only 3 engines") });
  });

  it("shows RankbyAI's live price in the table, or a link to pricing when the offer cannot be read", () => {
    expect(renderToStaticMarkup(<FactTableView table={PROFOUND_PRICING} offer={offer(1)} />)).toContain("$29 once");
    expect(renderToStaticMarkup(<FactTableView table={PROFOUND_PRICING} offer={null} />)).toContain("See pricing");
  });

  it("has 6 FAQs, the same in the FAQPage JSON-LD, and no rating markup", () => {
    expect(page.faqs).toHaveLength(6);
    const ld = faqLd(page.faqs, `https://rankbyai.live${PATH}#faq`) as { mainEntity: { name: string }[] };
    expect(ld.mainEntity.map((q) => q.name)).toEqual(page.faqs.map((f) => f.q));
    expect(JSON.stringify(ld)).not.toMatch(/AggregateRating|ratingValue/);
  });

  it("has exactly one body call to action, to /free-check", () => {
    expect(page.ctaLabel).toBeTruthy();
    expect(page.ctaHref).toBe("/free-check");
  });

  it("makes no best/first/only/cheapest claims and uses no em dashes", () => {
    const text = textOf();
    expect(text).not.toMatch(/\b(best|the first|the only|#1|cheapest|powerful|affordable)\b/i);
    expect(text).not.toContain("—");
  });
});
