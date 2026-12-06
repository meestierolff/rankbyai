/**
 * Facts about other tools for the comparison tables on the search pages (lib/seo-pages.ts).
 *
 * Rules:
 *  - Every competitor cell was read on that vendor's own public page on VERIFIED_ON and carries the
 *    page it came from. Nothing is from memory, reviews or third-party blogs.
 *  - Where a page says nothing about a point, the cell says "No mention found" (not "No").
 *  - Where a fact could not be verified (price not published, page contradicts itself, a redirect to
 *    another brand), the cell says so and points at the vendor's page.
 *  - Re-verify on the vendor's page before editing a cell, and change VERIFIED_ON with it.
 *
 * The homepage, calculator and pricing scenario use COMPETITORS in pricing-constants.ts (its own date);
 * this file is only for the comparison tables, so a change here never moves the homepage numbers.
 */
import { AI_GRID_SIZES, MAPS_GRID_RANGE } from "@/lib/pricing-constants";

export const VERIFIED_ON = "20 Nov 2026";

export type Vendor = "rankbyai" | "localfalcon" | "brightlocal" | "semrush" | "semrushai" | "peec" | "profound" | "otterly" | "localviking";
export type Row = "pay" | "price" | "engines" | "aiGrid" | "mapsGrid" | "api" | "reports" | "citations";

export interface Cell {
  text: string;
  /** The vendor page the fact was read on. */
  source?: string;
  /** Not a verified fact (no mention found, not published, conflicting): rendered dimmed. */
  unknown?: boolean;
}

export const VENDOR_NAME: Record<Vendor, string> = {
  rankbyai: "RankbyAI", localfalcon: "Local Falcon", brightlocal: "BrightLocal", semrush: "Semrush Map Rank Tracker", semrushai: "Semrush AI Visibility Toolkit",
  peec: "Peec AI", profound: "Profound", otterly: "Otterly.AI", localviking: "Local Viking",
};

export const ROW_LABEL: Record<Row, string> = {
  pay: "How you pay",
  price: `Published price (verified ${VERIFIED_ON})`,
  engines: "AI assistants tracked",
  aiGrid: "AI answers on a map grid",
  mapsGrid: "Google Maps grid",
  api: "API and MCP",
  reports: "Reports and white-label",
  citations: "Citations and reviews",
};
export const ROWS: Row[] = ["pay", "price", "engines", "aiGrid", "mapsGrid", "api", "reports", "citations"];

const NO_MENTION = (source: string): Cell => ({ text: "No mention found", source, unknown: true });
const SEE = (source: string): Cell => ({ text: "See their site", source, unknown: true });

const LF = { pricing: "https://www.localfalcon.com/pricing", ai: "https://www.localfalcon.com/features/ai-search-visibility", llms: "https://www.localfalcon.com/llms.txt" };
const BL = {
  pricing: "https://www.brightlocal.com/pricing/", ai: "https://www.brightlocal.com/local-seo-tools/local-ai-visibility/",
  grid: "https://www.brightlocal.com/local-seo-tools/rankings/local-search-grid/",
  rankTracker: "https://www.brightlocal.com/local-seo-tools/rankings/local-rank-tracker/",
};
const SR = { local: "https://www.semrush.com/pricing/local/", localFeatures: "https://www.semrush.com/features/local-seo/", ai: "https://www.semrush.com/pricing/ai/", mcp: "https://www.semrush.com/mcp/", plans: "https://www.semrush.com/pricing/seo-ai-search/" };
const PEEC = { pricing: "https://peec.ai/pricing", agencies: "https://peec.ai/pricing-agencies", changelog: "https://peec.ai/changelog" };
const PROFOUND = { pricing: "https://www.tryprofound.com/pricing", mcp: "https://www.tryprofound.com/features/mcp", agencies: "https://www.tryprofound.com/solutions/agencies" };
/** Profound's pricing page, for links in running text (/blog/profound-pricing). */
export const PROFOUND_PRICING_URL = PROFOUND.pricing;
const OTTERLY = { pricing: "https://otterly.ai/pricing", home: "https://otterly.ai/" };
const LV = { home: "https://localviking.com/", grid: "https://localviking.com/geogrid-visibility-tracking", roadmap: "https://localviking.com/feature-roadmap", reports: "https://localviking.com/gmb-reporting" };

/** Competitor cells. RankbyAI's own cells are built from the live offer (rankbyaiCells). */
export const FACTS: Record<Exclude<Vendor, "rankbyai">, Record<Row, Cell>> = {
  localfalcon: {
    pay: { text: "Subscription with scan credits; one credit is one grid point", source: LF.pricing },
    price: { text: "Starter $24.99/mo, or $299.88 billed yearly with 90,000 credits a year", source: LF.pricing },
    engines: { text: "ChatGPT, Google AI Overviews, Google AI Mode, Gemini, Grok", source: LF.ai },
    aiGrid: { text: "Yes: the same prompt from every grid point, 9 to 441 points", source: LF.ai },
    mapsGrid: { text: "Yes, 3×3 to 21×21; Google Maps and Apple Maps", source: LF.pricing },
    api: { text: "MCP server on every plan. API: listed on every plan in its table, while its FAQ says it starts above Starter monthly", source: LF.pricing },
    reports: { text: "White-label reports on the Premium plan", source: LF.pricing },
    citations: { text: "Finds relevant citations; automated review responses on most plans", source: LF.pricing },
  },
  brightlocal: {
    pay: { text: "Subscription by plan (Track, Manage, Grow) and number of locations; monthly or yearly", source: BL.pricing },
    price: { text: "Track, 1 location: $41/mo, or $369 billed yearly. 6–10 locations: $83/mo, or $747 yearly", source: BL.pricing },
    engines: { text: "Google AI Overviews, Google AI Mode, ChatGPT", source: BL.ai },
    aiGrid: { text: "Tracks AI answers per location (“anchored to a specific location”); its page does not describe a grid", source: BL.ai, unknown: true },
    mapsGrid: { text: "Yes: Local Search Grid, 3×3 to 15×15", source: BL.grid },
    api: { text: "APIs on Manage and Grow; MCP server on Grow", source: BL.pricing },
    reports: { text: "White-label on every plan", source: BL.pricing },
    citations: { text: "Yes: citation tracking and building; review tools on Grow", source: BL.pricing },
  },
  semrush: {
    pay: { text: "Subscription per location (Local toolkit), inside the Semrush platform", source: SR.local },
    price: { text: "Local Base: $30/mo per location, billed yearly (Map Rank Tracker, 375 credits)", source: SR.local },
    engines: { text: "Not part of Map Rank Tracker; Semrush sells AI visibility separately", source: SR.localFeatures },
    aiGrid: NO_MENTION(SR.localFeatures),
    mapsGrid: { text: "Yes: Google Maps rankings as a heatmap around an area", source: SR.localFeatures },
    api: SEE(SR.local),
    reports: SEE(SR.local),
    citations: SEE(SR.local),
  },
  semrushai: {
    pay: { text: "Subscription per domain, or inside the SEO + AI Search plans", source: SR.ai },
    price: { text: "Base: $99/mo per domain, billed yearly (25 prompts tracked daily)", source: SR.ai },
    engines: { text: "ChatGPT, Google AI, Gemini, Perplexity", source: SR.ai },
    aiGrid: NO_MENTION(SR.ai),
    mapsGrid: { text: "Not in this toolkit (Map Rank Tracker is a separate product)", source: SR.local },
    api: { text: "MCP on Semrush One Starter and Pro+ (the toolkit is not on that list); API on Advanced", source: SR.mcp },
    reports: { text: "White-label through the Pro Report add-on ($20/mo)", source: SR.ai },
    citations: SEE(SR.ai),
  },
  peec: {
    pay: { text: "Monthly subscription by prompts and AI models; 15% off with yearly billing", source: PEEC.pricing },
    price: { text: "Starter $95/mo (50 prompts, 3 models), Pro $245/mo, Advanced $495/mo; Enterprise custom", source: PEEC.pricing },
    engines: { text: "Choose 3 of ChatGPT, Perplexity, AI Overview, AI Mode, Gemini and others", source: PEEC.pricing },
    aiGrid: { text: "No mention found. Prompts can run from chosen countries, and ChatGPT's local results are shown on a map", source: PEEC.changelog, unknown: true },
    mapsGrid: NO_MENTION(PEEC.pricing),
    api: { text: "MCP on every plan. API: from Pro in its plan table, while its Enterprise card lists API access as an addition", source: PEEC.pricing },
    reports: { text: "Shareable client dashboards on agency plans; white-label not mentioned", source: PEEC.agencies },
    citations: NO_MENTION(PEEC.pricing),
  },
  profound: {
    pay: { text: "Custom contracts (Enterprise and Agency Enterprise)", source: PROFOUND.pricing },
    price: { text: "Not published (“Custom”). Its Starter and Growth plans were retired in September 2026", source: PROFOUND.pricing, unknown: true },
    engines: { text: "Up to 10, including ChatGPT, Perplexity, Google AI Mode, Gemini, Claude and Google AI Overviews", source: PROFOUND.pricing },
    aiGrid: { text: "No mention found; regions are “Custom”", source: PROFOUND.pricing, unknown: true },
    mapsGrid: NO_MENTION(PROFOUND.pricing),
    api: { text: "API included; MCP for Enterprise customers", source: PROFOUND.mcp },
    reports: { text: "Agency client workspaces; white-label not mentioned", source: PROFOUND.agencies },
    citations: NO_MENTION(PROFOUND.pricing),
  },
  otterly: {
    pay: { text: "Subscription sized in credits (one prompt on one AI engine once = one credit); monthly or yearly", source: OTTERLY.pricing },
    price: {
      text: "Lite $29, Standard $189, Premium $489 a month as displayed; the page does not say whether these are the monthly or the yearly-billing rates",
      source: OTTERLY.pricing, unknown: true,
    },
    engines: { text: "ChatGPT, Google AI Overviews, Perplexity, Microsoft Copilot, Google AI Mode, Gemini, Claude", source: OTTERLY.pricing },
    aiGrid: { text: "No mention found; it monitors by country", source: OTTERLY.pricing, unknown: true },
    mapsGrid: NO_MENTION(OTTERLY.pricing),
    api: { text: "API and MCP requests on Standard and Premium", source: OTTERLY.pricing },
    reports: { text: "Branded Looker Studio reports for agency partners", source: OTTERLY.pricing },
    citations: NO_MENTION(OTTERLY.pricing),
  },
  localviking: {
    pay: { text: "Monthly subscription (see the price note)", source: LV.home },
    price: {
      text: "Not verified: localviking.com/pricing redirects to a LocalOptics pricing page that does not name Local Viking",
      source: LV.home, unknown: true,
    },
    engines: { text: "No AI visibility tracking mentioned", source: LV.roadmap, unknown: true },
    aiGrid: NO_MENTION(LV.roadmap),
    mapsGrid: { text: "Yes: GeoGrid, including a mode that runs on your own Google Places API key", source: LV.grid },
    api: { text: "API released; MCP not mentioned", source: LV.roadmap },
    reports: { text: "White-label on Pro and above", source: LV.reports },
    citations: { text: "Google Business Profile management and review responses; citations not mentioned", source: LV.home },
  },
};

/** RankbyAI's own column. `price` comes from the live offer. */
export function rankbyaiCells(price: string): Record<Row, Cell> {
  return {
    pay: { text: "Once, for lifetime access; scans on your own API keys at the vendors' prices" },
    price: { text: price },
    engines: { text: "ChatGPT, Perplexity and Gemini, through their official APIs" },
    aiGrid: { text: "Yes: 1×1, 3×3 or 5×5 points, next to the Maps rank" },
    mapsGrid: { text: `Yes, ${MAPS_GRID_RANGE} points` },
    api: { text: "REST API and MCP server" },
    reports: { text: "White-label share links and PDFs; bulk prospect reports" },
    citations: { text: "No (it measures, audits and reports)" },
  };
}

export const cellFor = (vendor: Vendor, row: Row, ourPrice: string): Cell => (vendor === "rankbyai" ? rankbyaiCells(ourPrice)[row] : FACTS[vendor][row]);

// ───────────────────────── BrightLocal vs Whitespark (/brightlocal-vs-whitespark) ─────────────────────────
// A two-vendor table with its own rows and its own check dates, kept out of FACTS so a change here
// never re-dates the other comparison pages. Every cell names the vendor page(s) it was read on and
// the day it was read; a cell not re-read on the table's main date keeps its older date.

/** A fact table cell: the text, the vendor page(s) it was read on, and the day it was read. */
export interface DatedCell {
  text: string;
  sources?: string[];
  /** Day the cell was read, when it differs from the table's main check date (shown next to the cell). */
  readOn?: string;
  /** Not a verified fact ("No mention found" and the like): rendered dimmed. */
  unknown?: boolean;
}

/** RankbyAI's price: filled in from the live offer at render time, never written down here. */
export const OUR_LIVE_PRICE = "rankbyai-live-price" as const;

export interface FactTable {
  caption: string;
  /** Main check date of the vendor cells, e.g. "24 Nov 2026". */
  checkedOn: string;
  columns: { name: string; ours?: boolean }[];
  rows: { label: string; cells: (DatedCell | typeof OUR_LIVE_PRICE)[] }[];
  footnote: string;
}

export const WS = {
  pricing: "https://whitespark.ca/pricing/",
  grids: "https://whitespark.ca/local-ranking-grids/",
  rankTracker: "https://whitespark.ca/local-rank-tracker/",
  citationFinder: "https://whitespark.ca/local-citation-finder/",
  /** Whitespark's own BrightLocal comparison (linked from its footer; not read by us). */
  vsBrightlocal: "https://whitespark.ca/whitespark-vs-brightlocal-alternative-rank-tracking/",
};

/** Read on brightlocal.com and whitespark.ca on 24 Nov 2026, except cells marked with their own date. */
/**
 * /blog/profound-pricing: Profound as read on 5 Dec 2026, on BOTH tabs of its pricing page ("For brands" is in
 * the server HTML; "For agencies" renders only after a click, so a plain fetch misses Agency Enterprise).
 * Page-only, like the table below: FACTS.profound and the pages built on it are not changed here.
 */
export const PROFOUND_PRICING: FactTable = {
  caption: "Profound and RankbyAI: what is published",
  checkedOn: "5 Dec 2026",
  columns: [{ name: "Profound" }, { name: "RankbyAI (ours)", ours: true }],
  rows: [
    {
      label: "Plans listed",
      cells: [
        { text: "Two, both “Custom”: Enterprise (“For brands” tab) and Agency Enterprise (“For agencies” tab)", sources: [PROFOUND.pricing] },
        { text: "One payment while the lifetime deal is open; scans run on your own API keys at the vendors' prices" },
      ],
    },
    { label: "Published price", cells: [{ text: "Not published: “Custom”, “Tailored packages”", sources: [PROFOUND.pricing], unknown: true }, OUR_LIVE_PRICE] },
    {
      label: "Agency plan",
      cells: [
        { text: "Agency Enterprise, “Custom”, with tailored client and pitch workspaces", sources: [PROFOUND.pricing] },
        { text: "No separate agency plan: the same product, with white-label reports" },
      ],
    },
    {
      label: "Free trial",
      cells: [
        { text: "Not mentioned on the pricing page; every button books a demo", sources: [PROFOUND.pricing], unknown: true },
        { text: "A free check of 9 points across a business's area, without an account" },
      ],
    },
    {
      label: "Answer engines",
      cells: [
        { text: "Up to 10: ChatGPT, Perplexity, Google AI Mode, Gemini, DeepSeek, Claude, Google AI Overviews, Exa Search, Muse Spark and Qwen", sources: [PROFOUND.pricing] },
        { text: "3: ChatGPT, Perplexity and Gemini, through their official APIs" },
      ],
    },
    {
      label: "Local / map grid",
      cells: [
        { text: "Regions are “Custom”; no map grid mentioned", sources: [PROFOUND.pricing], unknown: true },
        { text: "AI answers at 1×1, 3×3 or 5×5 points around a business, next to its Google Maps rank at the same points" },
      ],
    },
    {
      label: "Real drawbacks",
      cells: [
        { text: "No public price; a demo comes before any figure", sources: [PROFOUND.pricing] },
        { text: "Only 3 engines; no citation building, listings or review management; scans need your own API keys unless you buy a scan pack" },
      ],
    },
    {
      label: "API and MCP",
      cells: [
        { text: "API on both plans; the MCP server is “available to Enterprise customers”", sources: [PROFOUND.pricing, PROFOUND.mcp] },
        { text: "REST API and MCP server" },
      ],
    },
  ],
  footnote:
    "Profound cells were read on Profound's public pages on 5 December 2026, on both the “For brands” and “For agencies” tabs of its pricing page. Plans change, so check Profound's page before you decide. We make RankbyAI.",
};

export const BRIGHTLOCAL_VS_WHITESPARK: FactTable = {
  caption: "BrightLocal vs Whitespark (and where RankbyAI fits)",
  checkedOn: "24 Nov 2026",
  columns: [{ name: "BrightLocal" }, { name: "Whitespark" }, { name: "RankbyAI (ours)", ours: true }],
  rows: [
    {
      label: "How you buy",
      cells: [
        { text: "One suite: a plan (Track, Manage or Grow) for a number of locations, billed monthly or yearly", sources: [BL.pricing] },
        { text: "Each product on its own (“Our software and services are sold individually”); no bundle", sources: [WS.pricing] },
        { text: "One payment while the lifetime deal is open; scans run on your own API keys" },
      ],
    },
    {
      label: "Entry price",
      cells: [
        { text: "Track, 1 location: $41/mo, or $369 billed yearly", sources: [BL.pricing] },
        {
          text: "Local Ranking Grids from $10/mo. Local Rank Tracker from $14/mo billed yearly ($17 billed monthly). Local Citation Finder from $33/mo billed yearly ($39 billed monthly)",
          sources: [WS.pricing, WS.rankTracker, WS.citationFinder],
        },
        OUR_LIVE_PRICE,
      ],
    },
    {
      label: "Google Maps grid",
      cells: [
        { text: "Local Search Grid, 3×3 to 15×15; on Track for up to five keywords", sources: [BL.grid, BL.pricing] },
        { text: "Local Ranking Grids, up to 225 points; each grid point scanned costs 1 credit", sources: [WS.grids] },
        { text: `Yes, ${MAPS_GRID_RANGE} points` },
      ],
    },
    {
      label: "Local rank tracking by keyword",
      cells: [
        { text: "Local Rank Tracker in Track: up to 100 keywords and four competitors, on Google Search, Google Maps and Bing", sources: [BL.pricing, BL.rankTracker] },
        { text: "Local Rank Tracker: local packs, maps and organic results in Google and Bing", sources: [WS.rankTracker] },
        { text: "No: Google Maps grid only, no organic or Bing tracking" },
      ],
    },
    {
      label: "AI answers (ChatGPT, Gemini…)",
      cells: [
        { text: "Local AI Visibility Tracker in every plan: ChatGPT, Google AI Overviews and Google AI Mode, per location (“anchored to a specific location”)", sources: [BL.ai] },
        { text: "No mention found on the five pages we read. Its grids connect to your own AI tools over MCP", sources: [WS.grids], unknown: true },
        { text: "Yes: ChatGPT, Perplexity and Gemini, the same question at each grid point, next to the Maps rank" },
      ],
    },
    {
      label: "Citations",
      cells: [
        { text: "Citation monitoring in Track; Citation Builder pay-as-you-go, from $3.20 per site or as low as $2 with bulk credits", sources: [BL.pricing] },
        { text: "Local Citation Finder $33–$149/mo; Listings Service (citation building and cleanup) $20–$999 one-time", sources: [WS.pricing] },
        { text: "No" },
      ],
    },
    {
      label: "Reviews",
      cells: [
        { text: "Review tools on Grow: monitor, get and publish reviews", sources: [BL.pricing] },
        { text: "Reputation Builder, $79/mo per location", sources: [WS.pricing] },
        { text: "No" },
      ],
    },
    {
      label: "Google Business Profile management",
      cells: [
        { text: "Manage adds business-detail sync on key sites (Active Sync) and Google Business Profile post scheduling", sources: [BL.pricing] },
        { text: "Local Platform, $1/mo per location (“A better way to manage Google Business Profiles”)", sources: [WS.pricing] },
        { text: "No" },
      ],
    },
    {
      label: "API and MCP",
      cells: [
        { text: "APIs on Manage and Grow; MCP server on Grow", sources: [BL.pricing], readOn: "20 Nov 2026" },
        { text: "Grids: an API and an MCP connection", sources: [WS.grids] },
        { text: "REST API and MCP server" },
      ],
    },
    {
      label: "White-label",
      cells: [
        { text: "White-label on every plan", sources: [BL.pricing], readOn: "20 Nov 2026" },
        { text: "White-label shareable URLs for grids and rank tracking", sources: [WS.grids, WS.rankTracker] },
        { text: "Share links and PDFs; bulk prospect reports" },
      ],
    },
    {
      label: "Free trial",
      cells: [
        { text: "14 days, no card", sources: [BL.pricing] },
        { text: "Local Rank Tracker: 14-day free trial. Local Ranking Grids: 200 trial credits, no card", sources: [WS.rankTracker, WS.grids] },
        { text: "Free check of one business across its area (9 points, up to 10 miles out): three AI assistants and its Maps rank, no sign-up, no card" },
      ],
    },
  ],
  footnote:
    "Figures from each vendor's own public pages, read on 24 November 2026 (cells marked 20 Nov 2026 were read on 20 November 2026). Prices in US dollars, as listed. Plans change, so check the vendor page before buying. “No mention found” means the pages we read say nothing about it, not that the product lacks it. We make RankbyAI.",
};

// ───────────────────── BrightLocal alternatives at a glance (/alternatives/brightlocal) ─────────────────────
// One row per tool, listed A–Z under BrightLocal as the reference row. Its own check date, kept out of
// FACTS so a change here never re-dates the other comparison pages. The price column was read on each
// vendor's public pricing page on `checkedOn`; a cell read on another day carries `readOn`.

/** RankbyAI's price summary in a tool row: built from the live offer and pack prices at render time, never written down here. */
export const OUR_LIVE_OFFER = "rankbyai-live-offer" as const;

export interface ToolTable {
  /** Accessible name of the table. */
  caption: string;
  /** Main check date of the price column, e.g. "1 Dec 2026". */
  checkedOn: string;
  /** Column headings after "Tool". */
  columns: string[];
  rows: { tool: string; note?: string; ours?: boolean; cells: (DatedCell | typeof OUR_LIVE_OFFER)[] }[];
}

const LD = { pricing: "https://www.localdominator.co/pricing" };
const LOCALO = { pricing: "https://localo.com/pricing" };

export const BRIGHTLOCAL_ALTERNATIVES: ToolTable = {
  caption: "BrightLocal and seven alternatives, A–Z",
  checkedOn: "1 Dec 2026",
  columns: ["Main job", "Published price (checked 1 Dec 2026, vendor page)", "AI answers", "One real drawback"],
  rows: [
    {
      tool: "BrightLocal", note: "for reference",
      cells: [
        { text: "Full local SEO suite: rankings, Local Search Grid, citations, reviews, white-label reports" },
        { text: "Track, 1 location: $41/mo billed monthly or $369/yr ($31/mo). Manage, 1 location: $54/mo or $485/yr. Grow, 1 location: $65/mo or $584/yr. Track, 6–10 locations: $83/mo or $747/yr.", sources: [BL.pricing] },
        { text: "Local AI Visibility Tracker in every plan (AI Overviews, AI Mode, ChatGPT), up to 20 prompts per location", sources: [BL.ai], readOn: "20 Nov 2026" },
        { text: "Price rises with the number of locations" },
      ],
    },
    {
      tool: "Local Dominator",
      cells: [
        { text: "Google Maps geo-grid tracking on credits" },
        // Read in a browser on 1 Dec 2026 (the brief's own fetch that morning hit a bot check). Monthly rates
        // only: the yearly rates for Pro and Powerhouse carried a Black Friday offer that day.
        { text: "Billed monthly: Lite $39/mo (5,000 credits a month), Advanced $59/mo (10,000), Pro $97/mo (30,000), Powerhouse $197/mo (65,000). Lite $33/mo and Advanced $49/mo billed yearly.", sources: [LD.pricing] },
        { text: "See their site", unknown: true },
        { text: "Credit-based, so cost depends on grid size and frequency" },
      ],
    },
    {
      tool: "Local Falcon",
      cells: [
        { text: "Map grids for Google and Apple Maps, AI answers on a grid" },
        {
          text: "Monthly: Starter $24.99 (7,500 credits), Basic $49.99 (15,150), Pro $99.99 (31,250), Premium $199.99 (63,150). Yearly: $299.88, $599.88, $1,199.88, $2,399.88. Extra pay-as-you-go credits $0.05 each, and those do not expire. 1 credit = 1 grid point.",
          sources: [LF.pricing],
        },
        { text: "ChatGPT, AI Overviews, AI Mode, Gemini, Grok (its AI search page, read 20 Nov 2026)", sources: [LF.ai] },
        { text: "Credits on a monthly plan expire at the end of each month; credits on a yearly plan expire at the end of the year (its pricing FAQ)", sources: [LF.pricing] },
      ],
    },
    {
      tool: "Local Viking",
      cells: [
        { text: "Google Business Profile management with a GeoGrid" },
        { text: "See their site", unknown: true },
        { text: "See their site", unknown: true },
        { text: "See their site", unknown: true },
      ],
    },
    {
      tool: "Localo",
      cells: [
        { text: "Local SEO for single businesses and agencies: profile tasks, posts, reviews" },
        { text: "Single Business $39/mo and Pro $149/mo, both billed yearly, shown with a “−30%” and “2 months free” Black Friday offer on 1 Dec 2026. Regular price: See their site.", sources: [LOCALO.pricing] },
        { text: "See their site", unknown: true },
        { text: "The price shown on 1 Dec includes a promotion; re-check after it ends" },
      ],
    },
    {
      tool: "RankbyAI", note: "ours", ours: true,
      cells: [
        { text: "AI answers and Maps rank on the same grid points, Local AI Audit, white-label prospect reports, API + MCP" },
        OUR_LIVE_OFFER,
        { text: `ChatGPT, Perplexity, Gemini through their official APIs, grids up to ${AI_GRID_SIZES.at(-1)}×${AI_GRID_SIZES.at(-1)}` },
        { text: "No citation building or review management; you bring your own API keys or buy credits" },
      ],
    },
    {
      tool: "Semrush Local",
      cells: [
        { text: "Local toolkit (listings, map rank tracker) inside the Semrush platform" },
        // An internal page: rendered as a link on this site, not as a vendor source.
        { text: "See their site. Our notes:", sources: ["/blog/semrush-map-rank-tracker"], unknown: true },
        { text: "See their site", unknown: true },
        { text: "Sits inside a wider Semrush subscription" },
      ],
    },
    {
      tool: "Whitespark",
      cells: [
        { text: "Separate tools: Local Ranking Grids, Local Rank Tracker, Citation Finder, Reputation Builder, plus services" },
        { text: "Local Ranking Grids from $10/mo; Local Rank Tracker $14–$200/mo; Local Citation Finder $33–$149/mo; Reputation Builder $79/mo per location.", sources: [WS.pricing] },
        { text: "See their site", unknown: true },
        { text: "You buy and manage several tools to match one suite (its own choice not to force a bundle)" },
      ],
    },
  ],
};
