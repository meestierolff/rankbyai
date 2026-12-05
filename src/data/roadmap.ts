/**
 * The public changelog and roadmap (/roadmap). "Shipped" is taken from the git history of this
 * repository (merged work, by the date it went live), rewritten for customers: no internal fixes,
 * listings or tooling. Only things that are live go under "shipped". Add an entry with each release.
 */
import { PITCH_TIERS } from "@/lib/pitch/rules";

export interface Release { date: string; title: string; items: string[] }
/** What is on sale in this deployment (lib/availability). */
export interface SaleState { packsOpen: boolean; pitchOpen: boolean }
type Switch = "packs" | "pitch";
/**
 * An item that is only true while a switch is on: scan packs and the pitch plan are listed as shipped only
 * while they are on sale, so /roadmap and /pricing cannot disagree.
 */
type Item = string | { text: string; when: Switch };
const isOn = (s: Switch, state: SaleState) => (s === "packs" ? state.packsOpen : state.pitchOpen);
const { pitch_10: P10, pitch_30: P30 } = PITCH_TIERS;
interface Entry { date: string; title: string; items: Item[] }

const ENTRIES: Entry[] = [
  {
    date: "2026-11-29",
    title: "Free check across the service area, and scan packs without API keys",
    items: [
      "The free check is now the first thing on the homepage, and it covers the area: 9 points up to 10 miles out (you choose 3 to 25), on ChatGPT, Perplexity, Gemini and Google Maps. The result shows on the same page.",
      "Results and reports lead with the gap: where the business is not named, and who is named instead.",
      { text: "Scan packs ($19 for 25 credits, $59 for 100) run on our API keys and no longer need lifetime access. A pack bought from a free check starts the full grid for that business right away.", when: "packs" },
      "Prospect reports cover a 10-mile area by default (you choose 2 to 25 miles), with a 7×7 Google Maps grid.",
      {
        text: `Pitch plan: ready-to-send white-label prospect reports every month ($${P10.priceUsd} for ${P10.reports}, $${P30.priceUsd} for ${P30.reports}), each with its email teaser and image. You send them; we never contact anyone.`,
        when: "pitch",
      },
    ],
  },
  {
    date: "2026-11-24",
    title: "AI index and comparisons",
    items: ["SEO Agency AI Index: which agencies ChatGPT names, in 387 cities.", "BrightLocal vs Whitespark comparison, dated and sourced.", "Request a country or language from any report."],
  },
  {
    date: "2026-11-23",
    title: "Citation workflow",
    items: [
      "Prompt packs: ask the buyer questions your client's customers ask, and see which pages the AI answers lean on.",
      "Cited-page inventory, including the pages that leave the business out.",
      "Citation targets: pages that list competitors in best/top/review lists, ranked by estimated traffic.",
      "Online prompt packs for businesses that sell online, without a place in the question.",
    ],
  },
  {
    date: "2026-11-21",
    title: "Why it changed",
    items: [
      "Email teaser for prospect reports: a short email, a comparison image and the report link, ready to send yourself.",
      "\"Why it changed\" note between two AI scans, with the sources that came and went.",
      "Consistency checks: the same AI grid twice, and optionally in a second language.",
      "Crawler check in the audit: the likely cause and the exact fix when AI crawlers are blocked, including Cloudflare.",
    ],
  },
  {
    date: "2026-11-20",
    title: "Audit for AI search, and sign-in for AI assistants",
    items: [
      "The audit checks whether search engines and AI assistants can find and quote the site.",
      "Top-3 reach on Maps grids, and a review request kit.",
      "Connect Claude, ChatGPT, Cursor or Codex to RankbyAI with a sign-in (OAuth) instead of an API key.",
      "The free check runs without an account.",
    ],
  },
  {
    date: "2026-11-19",
    title: "Grids where you want them",
    items: ["Centre a grid on any point, or correct a business's pin.", "AI assistants are asked in the business's own language.", "Report links can open on the map or on the rank grid."],
  },
  {
    date: "2026-11-18",
    title: "Reports for the lead",
    items: [
      "Reports built for the person you send them to: the map, the verbatim answers, who is named instead, and a PDF.",
      "Google Maps grids up to 15×15, points you can skip, and 240 countries.",
      "Report links on your own domain.",
      "A fix prompt the lead can hand to their own AI assistant.",
    ],
  },
  {
    date: "2026-11-17",
    title: "Launch",
    items: [
      "AI visibility grids on ChatGPT, Perplexity and Gemini, and Google Maps grids on the same points.",
      "Bring your own API keys, with an estimate before every scan.",
      "History, compare, schedules, live share links and white-label reports.",
      "Local AI Audit with evidence for every finding, and a Fix Kit.",
      "Prospect mode: find businesses, build a report for each, export PDF and CSV.",
      "REST API and MCP server.",
    ],
  },
];

/** What shipped, as true today: items behind a switch are left out while it is off. */
export function shipped(state: SaleState): Release[] {
  return ENTRIES.map((e) => ({
    date: e.date, title: e.title,
    items: e.items.flatMap((i) => (typeof i === "string" ? [i] : isOn(i.when, state) ? [i.text] : [])),
  }));
}

/** What we build next, in order. Not dated: each ships when it works. `until`: listed only while that switch is off. */
const NEXT: { title: string; detail: string; until?: Switch }[] = [
  {
    until: "pitch",
    title: "Pitch plan: ready-to-send prospect reports every month",
    detail: "Tell us your niches and area once. Each month you get a set of white-label reports on local businesses with a visible gap, each with its email teaser and image. You send them; we never contact anyone.",
  },
  {
    title: "Client monitoring",
    detail: "One scheduled scan per client each month on our keys, and a white-label report per client delivered automatically.",
  },
  {
    title: "Claude as a fourth AI engine",
    detail: "Ask Claude the same question at every grid point, next to ChatGPT, Perplexity and Gemini.",
  },
];

/** The "Next" list as true on this deployment: something already on sale is not "next". */
export const next = (state: SaleState): { title: string; detail: string }[] =>
  NEXT.filter((n) => !(n.until && isOn(n.until, state))).map(({ title, detail }) => ({ title, detail }));
