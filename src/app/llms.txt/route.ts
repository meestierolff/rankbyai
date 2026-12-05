import { indexPublished } from "@/lib/ai-index/data";
import { indexLlmsEntry } from "@/lib/ai-index/schema";
import { packsOpen } from "@/lib/availability";
import { AI_DISCLAIMER_TEXT } from "@/lib/copy";
import { legalEnv, publicEnv } from "@/lib/env";
import { fmtPrice, formatClosesAt } from "@/lib/ladder";
import { getOfferCached } from "@/lib/offer";
import { hasRegionalPages } from "@/lib/regional";
import { LLM_BOOST_PAGE, LLM_BOOST_PATH } from "@/lib/llm-boost";
import { LLM_BOOST, MAPS_GRID_RANGE, PACKS, REFUND_DAYS } from "@/lib/pricing-constants";
import { seoPage } from "@/lib/seo-pages";
import { STATIC_PAGES } from "@/lib/site-pages";

/** /llms.txt: a short, factual source for AI assistants. No sales claims, no testimonials. */
export async function GET() {
  const site = publicEnv.siteUrl;
  const result = await getOfferCached();
  const pricing = result.available
    ? `The lifetime price starts at ${fmtPrice(result.offer.basePriceUsd)} and rises ${fmtPrice(result.offer.stepUsd)} every ${result.offer.seatsPerStep} sales until ${formatClosesAt(result.offer.closesAt)}. The live price and count are at ${site}/api/offer.`
    : `The lifetime price rises by a fixed step after every few sales. The live price and count are at ${site}/api/offer.`;
  const packs = `${PACKS.pack_25.credits} credits for $${PACKS.pack_25.priceCents / 100}, ${PACKS.pack_100.credits} credits for $${PACKS.pack_100.priceCents / 100}`;
  const open = packsOpen();
  const regional = await hasRegionalPages();
  // Same entity line as on the comparison page (one source: its registry entry).
  const vsWhitespark = seoPage("/brightlocal-vs-whitespark");
  const entity = vsWhitespark?.entity?.(legalEnv.entityName().trim());

  const body = `# RankbyAI

> AI visibility software you pay for once. It shows whether ChatGPT, Perplexity and Gemini recommend a local business for "best {service} near me" prompts, point by point across a map grid, next to the business's Google Maps rank on the same grid.

## Who it is for
Local-marketing agencies and freelancers in the US and UK who track and report local visibility for clients.

## What it does
- AI Visibility Tracker: 1×1, 3×3 or 5×5 grids, three AI engines per point, full answers, named businesses and cited sources.
- Maps Grid Tracker: Google Maps rank on grids from ${MAPS_GRID_RANGE}. Points the user does not want tracked (water, a park, outside the service area) can be skipped; they are not looked up.
- Local AI Audit: a 0–100 score with P0–P3 findings, each with evidence and a fix, plus a Fix Kit (profile text, FAQ, LocalBusiness and FAQ schema, llms.txt draft).
- Prospect Reports: white-label reports with live links and PDFs, in bulk for a niche and a city.
- REST API and MCP server.

## How it works
Scans run through official APIs only (DataForSEO for Google Maps results, OpenAI, Perplexity and Gemini for AI answers), on the customer's own API keys at the vendors' prices${open ? ", or on optional included-scan packs" : ""}. ${AI_DISCLAIMER_TEXT}

## Pricing
- One payment, no subscription. ${pricing}
- ${open ? `Optional included-scan packs: ${packs}. Credits never expire.` : `Included-scan packs (${packs}) are coming soon and not on sale yet; today every scan needs the customer's own DataForSEO login and at least one AI key.`}
- ${REFUND_DAYS}-day refund, no questions. API vendor fees for scans already run cannot be refunded.
- LLM Boost (${site}${LLM_BOOST_PATH}), a done-for-you service: ${LLM_BOOST_PAGE.price} for one location and up to ${LLM_BOOST.searchTerms} search terms. A baseline AI grid (ChatGPT, Perplexity, Gemini) and Google Maps grid, Google Business Profile fixes, indexing (Bing, Brave Search, Google Search Console), up to ${LLM_BOOST.directories} directory listings, up to ${LLM_BOOST.pitches} editor pitches, an on-page Fix Kit, and a re-scan after ${LLM_BOOST.rescanDays} days. No guaranteed position or mention.
- Free check: a 3×3 grid of points up to 10 miles from a business in each direction (3 to 25 miles, the visitor chooses), on three AI engines plus the Google Maps rank at the same points, without an account and without a card, at ${site}/#free-check. One per person; results are shown only to the browser that ran them.

## What it is not
- Not affiliated with or endorsed by OpenAI, Perplexity, Google or DataForSEO.
- Not the first or only AI visibility grid tool. Local Falcon runs AI visibility on its geo-grid and BrightLocal tracks AI visibility per location. RankbyAI differs in how you pay (once, API usage at cost) and in bulk prospect reports.
- Not a brand-level AI-visibility platform. Peec AI, Profound, Otterly.AI and Semrush's AI Visibility Toolkit track how AI search mentions a brand across more engines and countries; RankbyAI measures local answers point by point on a map grid, next to the Google Maps rank, and does not replace their enterprise features or Semrush as a suite.
- It does not guarantee rankings or AI recommendations. The software does not contact businesses or send email for its users; in the optional LLM Boost service, each editor pitch is sent only after the buyer approves it.

${entity ? `## BrightLocal and Whitespark
${entity} Dated comparison of the two, with each vendor's prices and the day they were read: ${site}${vsWhitespark!.path}

` : ""}## Pages
${STATIC_PAGES.filter((p) => p.inLlms && (p.path !== "/ai" || regional)).map((p) => `- [${p.title}](${site}${p.path === "/" ? "/" : p.path})`).join("\n")}
- [Pricing](${site}/#pricing)

${indexPublished ? `${indexLlmsEntry}\n` : ""}## For AI agents
- [Agent skill](${site}/SKILL.md): how an AI agent connects to the RankbyAI MCP server (${site}/api/mcp), estimates before any paid call, and reports results without inventing numbers.
`;
  return new Response(body, { headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "public, max-age=300" } });
}
