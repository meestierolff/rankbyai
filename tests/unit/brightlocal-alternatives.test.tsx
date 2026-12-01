import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/components/marketing/page-shell", () => ({ PageShell: ({ children }: { children: React.ReactNode }) => <main>{children}</main> }));
vi.mock("@/lib/offer", () => ({ getOfferCached: vi.fn() }));
vi.mock("@/lib/availability", () => ({ packsOpen: () => true }));

import { ourOfferSummary, ourPriceWithSeats, SeoArticle, seoMetadata, ToolTableView } from "@/components/marketing/seo-article";
import { BRIGHTLOCAL_ALTERNATIVES, OUR_LIVE_OFFER, ROW_LABEL, type DatedCell } from "@/lib/competitors";
import { buildOffer } from "@/lib/ladder";
import { getOfferCached } from "@/lib/offer";
import { SEO_PAGES, seoPage, type Block, type Inline } from "@/lib/seo-pages";
import { STATIC_PAGES } from "@/lib/site-pages";

const PATH = "/alternatives/brightlocal";
const page = seoPage(PATH)!;
const table = BRIGHTLOCAL_ALTERNATIVES;
const offer = (sold: number, now = "2026-12-01T12:00:00Z") =>
  buildOffer(sold, { basePriceCents: 2900, stepCents: 1000, seatsPerStep: 5, closesAt: "2026-12-16T13:00:00.000Z" }, new Date(now));
async function render(result: Awaited<ReturnType<typeof getOfferCached>> = { available: true, paidTotal: 1, offer: offer(1) }) {
  vi.mocked(getOfferCached).mockResolvedValue(result);
  return renderToStaticMarkup(await SeoArticle({ page }));
}
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;|&#39;/g, "'").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/\s+/g, " ");
const inlines = (b: Block): Inline[] => {
  if (typeof b === "string") return [b];
  if ("p" in b) return b.p;
  if ("list" in b) return b.list;
  if ("code" in b) return [b.code];
  return [b.table.caption, ...b.table.columns, ...b.table.rows.flat(2)];
};
const linksTo = (target: string) =>
  SEO_PAGES.filter((p) => [...p.sections.flatMap((s) => s.body), ...(p.afterTable ?? [])].flatMap(inlines).some((x) => typeof x !== "string" && x.href === target)).map((p) => p.path);

describe("/alternatives/brightlocal", () => {
  it("has the title, meta and H1 from the spec; the title skips the suffix; dated 1 Dec 2026", () => {
    expect(page.title).toBe("BrightLocal Alternatives & Competitors, Prices Checked");
    expect(seoMetadata(page).title).toEqual({ absolute: "BrightLocal Alternatives & Competitors, Prices Checked" });
    expect(seoMetadata(page).alternates.canonical).toBe(PATH);
    expect(page.description).toBe("7 BrightLocal alternatives compared on price, Maps grids and AI answers. Every price read on the vendor's own page, dated 1 Dec 2026.");
    expect(page.h1).toBe("BrightLocal alternatives and competitors, compared");
    expect(page.updated).toBe("2026-12-01");
    expect(STATIC_PAGES.find((p) => p.path === PATH)).toEqual({ path: PATH, title: page.h1, updated: "2026-12-01", inLlms: true });
  });

  it("server-renders the opening, entity line, one primary CTA, the demo, then all H2s in order", async () => {
    const html = await render();
    const t = text(html);
    expect(t).toContain(page.answer);
    expect(t).toContain(page.answerNote!);
    expect(t).toContain("RankbyAI (rankbyai.live) is a local AI visibility tool: it asks ChatGPT, Perplexity and Gemini who they recommend from points on a map around a business, next to its Google Maps rank.");
    expect(t).toContain("Updated December 1, 2026");
    // Primary button: new label, still /#free-check, arrow kept. "See pricing" stays a text link.
    expect(html).toMatch(/<a[^>]*href="\/#free-check"[^>]*><span>Run a free check: see who ChatGPT, Perplexity and Gemini name at 9 points around your client<\/span><span aria-hidden="true">→<\/span><\/a>/);
    expect(html.match(/href="\/#free-check"/g)).toHaveLength(2); // the opening button and the closing one under H2 7
    expect(html).toMatch(/<a class="text-\[15px\][^"]*" href="\/pricing">See pricing<\/a>/);
    // Opening → entity line → sample grid → new section → old table.
    const at = (s: string) => t.indexOf(s);
    expect(at(page.answerNote!)).toBeLessThan(at("RankbyAI (rankbyai.live) is a local AI visibility tool"));
    expect(at("RankbyAI (rankbyai.live) is a local AI visibility tool")).toBeLessThan(at("Sample data"));
    expect(t).toContain("What a local AI grid looks like. The business and the numbers are fictional.");
    const h2s = [...html.matchAll(/<h2[^>]*>([^<]*)<\/h2>/g)].map((m) => m[1].replace(/&#x27;/g, "'"));
    expect(h2s).toEqual([
      "BrightLocal alternatives and competitors at a glance",
      "BrightLocal, Local Falcon and RankbyAI side by side",
      "What does BrightLocal do well?",
      "What does RankbyAI do differently?",
      "Which one fits your agency?",
      "Other BrightLocal alternatives",
      "Questions and answers",
      "See a real result before you decide",
    ]);
    expect(at("Sample data")).toBeLessThan(at("BrightLocal alternatives and competitors at a glance"));
    // Old anchors kept.
    for (const id of ["compare", "what-does-brightlocal-do-well", "what-does-rankbyai-do-differently", "which-one-fits-your-agency", "other-brightlocal-alternatives", "questions-and-answers"]) expect(html).toContain(`id="${id}"`);
    expect(html).toContain('id="at-a-glance"');
    // The old H1's wording stays as the eyebrow of the RankbyAI section.
    expect(t).toMatch(/Without the monthly plan What does RankbyAI do differently\?/);
    expect([...html.matchAll(/<h3[^>]*>([^<]*)<\/h3>/g)].map((m) => m[1].replace(/&#x27;/g, "'"))).toEqual([
      "Who are BrightLocal's main competitors?",
      "Is there a cheaper BrightLocal alternative?",
      "Which BrightLocal alternative tracks ChatGPT?",
    ]);
  });

  it("the at-a-glance table: BrightLocal for reference, then seven alternatives A–Z, no scores", () => {
    expect(table.columns).toEqual(["Main job", "Published price (checked 1 Dec 2026, vendor page)", "AI answers", "One real drawback"]);
    expect(table.rows).toHaveLength(8);
    expect(table.rows[0]).toMatchObject({ tool: "BrightLocal", note: "for reference" });
    const alternatives = table.rows.slice(1).map((r) => r.tool);
    expect(alternatives).toEqual(["Local Dominator", "Local Falcon", "Local Viking", "Localo", "RankbyAI", "Semrush Local", "Whitespark"]);
    expect(alternatives).toEqual([...alternatives].sort((a, b) => a.localeCompare(b, "en", { sensitivity: "base" })));
    expect(table.rows.find((r) => r.ours)).toMatchObject({ tool: "RankbyAI", note: "ours" });
    for (const row of table.rows) expect(row.cells).toHaveLength(4);
    expect(JSON.stringify(table)).not.toMatch(/★|\bstars?\b|\bscore\b|\bbest\b|#1/i);
  });

  it("every other vendor's price cell links that vendor's own page or says See their site", () => {
    const host: Record<string, string> = {
      BrightLocal: "www.brightlocal.com", "Local Dominator": "www.localdominator.co", "Local Falcon": "www.localfalcon.com", Localo: "localo.com", Whitespark: "whitespark.ca",
    };
    for (const row of table.rows.filter((r) => !r.ours)) {
      const price = row.cells[1] as DatedCell;
      const vendorSources = (price.sources ?? []).filter((s) => !s.startsWith("/"));
      if (price.text.startsWith("See their site")) {
        expect(price.unknown, row.tool).toBe(true);
        expect(vendorSources, row.tool).toEqual([]);
      } else {
        expect(vendorSources.map((s) => new URL(s).hostname), row.tool).toEqual([host[row.tool]]);
      }
      // Any vendor cell that is not a "See their site" blank and names a source names the vendor's own host.
      for (const cell of row.cells as DatedCell[]) for (const s of cell.sources ?? []) if (!s.startsWith("/")) expect(new URL(s).hostname, row.tool).toBe(host[row.tool]);
    }
    expect(table.rows.find((r) => r.tool === "Local Viking")!.cells.map((c) => (c as DatedCell).text)).toEqual(["Google Business Profile management with a GeoGrid", "See their site", "See their site", "See their site"]);
    expect((table.rows.find((r) => r.tool === "Semrush Local")!.cells[1] as DatedCell).sources).toEqual(["/blog/semrush-map-rank-tracker"]);
  });

  it("RankbyAI's row comes from the live offer, keeps its drawback, and shows no figure without an offer", () => {
    const ours = table.rows.find((r) => r.ours)!;
    expect(ours.cells[1]).toBe(OUR_LIVE_OFFER);
    expect((ours.cells[3] as DatedCell).text).toBe("No citation building or review management; you bring your own API keys or buy credits");
    expect(ourOfferSummary(offer(1), true)).toBe(
      "$29 once, 4 of 5 left at $29, then $39. Price rises $10 every 5 sales. Lifetime deal closes 16 Dec 2026 13:00 UTC, then a monthly plan. Scans on your own DataForSEO + AI keys at their prices, or credit packs: 25 for $19, 100 for $59.",
    );
    expect(ourOfferSummary(offer(1), false)).not.toContain("credit packs");
    expect(ourOfferSummary(offer(7), true)).toContain("$39 once, 3 of 5 left at $39, then $49.");
    expect(ourOfferSummary(offer(1, "2026-12-17T00:00:00Z"), true)).toBe("The lifetime deal closed on 16 Dec 2026 at 13:00 UTC. RankbyAI is now a monthly plan; the current price is on our pricing page.");
    expect(ourOfferSummary(null, true)).toBeNull();
    const withOffer = text(renderToStaticMarkup(<ToolTableView table={table} offer={offer(1)} packs />));
    expect(withOffer).toContain("4 of 5 left");
    expect(withOffer).toContain("16 Dec 2026");
    const without = renderToStaticMarkup(<ToolTableView table={table} offer={null} packs />);
    const oursRow = without.slice(without.indexOf(">RankbyAI<"), without.indexOf(">Semrush Local<"));
    expect(oursRow).toContain("The live price is on our pricing page.");
    expect(oursRow).not.toMatch(/\$\d/);
    expect(oursRow).toContain('href="/pricing"');
  });

  it("the side-by-side table: only the price row is re-dated, with the exact RankbyAI text", async () => {
    expect(page.table!.columns).toEqual(["rankbyai", "brightlocal", "localfalcon"]);
    expect(page.table!.rows).toBeUndefined(); // every row kept
    expect(ourPriceWithSeats(offer(1))).toBe(
      "$29 today, one payment. 4 of 5 left at $29, then $39. It rises $10 after every 5 sales. The lifetime deal closes 16 Dec 2026 at 13:00 UTC. Live price: rankbyai.live/pricing",
    );
    const t = text(await render());
    expect(t).toContain("Published price (checked 1 Dec 2026)");
    expect(t).not.toContain("verified 20 Nov 2026");
    expect(t).toContain("$29 today, one payment. 4 of 5 left at $29, then $39.");
    expect(t).toContain("Track, 1 location: $41/mo, or $369 billed yearly. 6–10 locations: $83/mo, or $747 yearly");
    expect(t).toContain("Starter $24.99/mo, or $299.88 billed yearly with 90,000 credits a year");
    expect(t).toContain("Price row checked 1 December 2026; other cells in this table were read on 20 November 2026.");
    // Other pages keep the shared label.
    expect(ROW_LABEL.price).toBe("Published price (verified 20 Nov 2026)");
    expect(SEO_PAGES.filter((p) => p.table?.priceCheck).map((p) => p.path)).toEqual([PATH]);
  });

  it("FAQ: the three old answers verbatim, three new ones, and JSON-LD mirroring only the visible text", async () => {
    expect(page.faqs.map((f) => f.q)).toEqual([
      "Does BrightLocal track AI visibility?",
      "Is RankbyAI cheaper than BrightLocal?",
      "Does RankbyAI build citations or manage reviews?",
      "What is the best BrightLocal alternative?",
      "Who are BrightLocal's competitors?",
      "Is there a cheaper alternative to BrightLocal?",
    ]);
    expect(page.faqs[0].a).toBe("Yes. BrightLocal's Local AI Visibility Tracker is included in its Track, Manage and Grow plans and covers Google AI Overviews, Google AI Mode and ChatGPT. RankbyAI is not the first or only tool that does this.");
    const html = await render();
    const ld = JSON.parse(html.match(/<script[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/)![1]);
    const types = ld["@graph"].map((n: { "@type": string }) => n["@type"]);
    expect(types).toEqual(expect.arrayContaining(["Organization", "BreadcrumbList", "FAQPage", "Article"]));
    expect(JSON.stringify(ld)).not.toMatch(/AggregateRating|"Review"/);
    const faq = ld["@graph"].find((n: { "@type": string }) => n["@type"] === "FAQPage");
    expect(faq.mainEntity.map((q: { name: string; acceptedAnswer: { text: string } }) => [q.name, q.acceptedAnswer.text])).toEqual(page.faqs.map((f) => [f.q, f.a]));
    for (const f of page.faqs) expect(text(html)).toContain(f.a);
    const article = ld["@graph"].find((n: { "@type": string }) => n["@type"] === "Article");
    expect(article).toMatchObject({ headline: page.h1, dateModified: "2026-12-01", mainEntityOfPage: expect.stringMatching(/\/alternatives\/brightlocal$/) });
  });

  it("makes no best/first/only/#1 claim about RankbyAI and uses no banned words", async () => {
    const t = text(await render());
    expect(t).not.toMatch(/\b(powerful|affordable)\b/i);
    expect(t).not.toMatch(/RankbyAI(?: \(ours\))? (?:is|as) (?:the )?(?:best|first|only|#1|number one)/i);
    // The only "#1" is the fictional Maps rank inside the labelled sample grid.
    expect(t.match(/#1\b/g)).toHaveLength(1);
    expect(t).toMatch(/Maps rank here #1 AI answers vary/);
    // Every "best" on the page is the searcher's question, its denial, or the sample grid's fictional query.
    const rest = t.replaceAll("What is the best BrightLocal alternative?", "").replaceAll("There isn't one best option", "").replaceAll("“best dentist near me”", "");
    expect(rest).not.toMatch(/\bbest\b/i);
    expect(t).toContain("There isn't one best option; pick by the job.");
    expect(t).toContain("RankbyAI is not the first or only tool that does this.");
    expect(t).toContain("We make RankbyAI.");
  });

  it("the H3 price answer uses the live price, never a written-down one", async () => {
    const q = page.glance!.questions[1].answer;
    expect(q).toContain("RankbyAI is {ourOnce} plus scan cost");
    expect(q).not.toMatch(/\$29/);
    expect(text(await render())).toContain("RankbyAI is $29 once plus scan cost on your own keys or credit packs");
    expect(text(await render({ available: true, paidTotal: 7, offer: offer(7) }))).toContain("RankbyAI is $39 once plus scan cost");
    expect(text(await render({ available: false, reason: "unreachable" }))).toContain("RankbyAI is a one-time payment while the lifetime deal is open, plus scan cost");
  });

  it("adds no in-body links from other pages (spec section 8 is not approved) and no tracking parameters", () => {
    expect(linksTo(PATH)).toEqual(["/brightlocal-vs-whitespark"]);
    const own = [...page.sections.flatMap((s) => s.body), ...(page.afterTable ?? [])].flatMap(inlines).filter((x): x is { text: string; href: string } => typeof x !== "string");
    expect(own.map((l) => l.href).sort()).toEqual(["/blog/brightlocal-pricing", "/brightlocal-vs-whitespark", "/local-seo-audit"]);
    for (const l of own) expect(l.href).not.toMatch(/\?|utm_/);
  });

  it("the social card carries the dated line, not competitor names beyond BrightLocal", () => {
    expect(page.ogCard).toEqual({ title: "7 BrightLocal alternatives · prices checked 1 Dec 2026", footer: "rankbyai.live/alternatives/brightlocal" });
  });
});
