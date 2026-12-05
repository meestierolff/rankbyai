import { SUPPORT_EMAIL } from "@/lib/copy";
import { LLM_BOOST as B } from "@/lib/pricing-constants";

/**
 * /llm-boost: the done-for-you service, paid once (offer of 4 Dec 2026). One source for the page, llms.txt
 * and the tests. Rules this copy keeps: no guaranteed position or mention, no "#1", no made-up results,
 * customers or percentages, no paid press release as a standard part, and it says plainly that the grid
 * measures three AI engines (Claude is reached through Brave Search, not measured).
 */
export const LLM_BOOST_PATH = "/llm-boost";
/** Last real edit (sitemap lastmod, "Updated" line). */
export const LLM_BOOST_UPDATED = "2026-12-05";

const usd = (n: number) => `$${n}`;

export const LLM_BOOST_PAGE = {
  title: "LLM Boost: Get Found by AI, With a Before and After",
  description: `Done for you, paid once: we make a local business easy for ChatGPT, Claude, Gemini and Perplexity to find, read and cite, and show a dated before/after grid. ${usd(B.priceUsd)}.`,
  eyebrow: "Done for you",
  h1: "LLM Boost: pay once, get found by AI, see the before and after.",
  sub: "We make your business easy for ChatGPT, Claude, Gemini and Perplexity to find, read and cite, and we show you a dated before/after grid across your service area.",
  price: `${usd(B.priceUsd)} one-time`,
  scope: `One location, up to ${B.searchTerms} search terms.`,
  disclaimer:
    "No one controls what an AI writes, so we don't guarantee a position or a mention. We guarantee the work listed here and a dated before/after measurement across your service area, per AI engine.",
  choices: [
    { who: "For local businesses", what: "the Boost only." },
    { who: "For agencies and freelancers", what: "the Boost + RankbyAI lifetime + a white-label resell kit." },
  ],
  included: [
    {
      title: "Baseline scan",
      detail: `A ${B.aiGrid}×${B.aiGrid} AI grid on ChatGPT, Perplexity and Gemini and an ${B.mapsGrid}×${B.mapsGrid} Google Maps grid across ${B.radiusMiles} miles, a prompt pack of about ${B.buyerQuestions} questions your customers ask, and the Local AI Audit.`,
    },
    {
      title: "Google Business Profile check and fix list",
      detail: "Categories, services, description, hours and photos. We make the changes if you give us access, or you make them from the list.",
    },
    {
      title: "Indexing where AI assistants look",
      detail: "Bing Webmaster Tools and IndexNow, your key pages submitted to Brave Search (Claude's web search uses Brave), and Google Search Console. We also check robots.txt, noindex tags and blocked AI crawlers.",
    },
    {
      title: `Up to ${B.directories} directory listings`,
      detail: "We claim new listings and correct existing ones (Google Business Profile, Bing Places, Apple Business Connect, Yelp or your country's equivalent, the main national directories and one or two for your trade), so your name, address and phone number match everywhere.",
    },
    {
      title: "Citation gaps and honest pitches",
      detail: `A list of the best-of lists and editorial pages AI already cites in your area where your business is missing, and up to ${B.pitches} pitches to their editors. You approve each pitch before it goes out. We never pay for a placement or trade links.`,
    },
    {
      title: "On-page Fix Kit",
      detail: "A section per service, an FAQ, LocalBusiness and FAQPage schema, an llms.txt file and a short text that names your town or area. We send it ready to paste; you or your web developer add it.",
    },
    {
      title: `Re-scan after ${B.rescanDays} days`,
      detail: "The same grids and questions again: before and after per AI engine, a note on what changed and which cited sources came and went, and a list of every live listing. White-label when you resell it.",
    },
    {
      title: "RankbyAI lifetime, for agencies and freelancers",
      detail: "The software to keep measuring after the Boost, on your own API keys at cost. Local businesses that don't want software get the live link to their report instead.",
    },
  ],
  measured: "The grids measure ChatGPT, Perplexity and Gemini through their official APIs. Claude is not in the grid yet.",
  notIncluded: "Not included: paid press releases, paid placements, reviews written by us, or a website redesign.",
  timeline: `Plan in ${B.planBusinessDays} business days. Listings and pitches run until about day 10. Re-scan after ${B.rescanDays} days.`,
  addOns: [
    `Extra location: +${usd(B.addOns.extraLocationUsd)}`,
    `Extra re-scan: +${usd(B.addOns.extraRescanUsd)}`,
    "Press release distribution: on request, only when you have real news",
  ],
  addOnsNote: "Add-ons are not sold online. Ask for them when you send your details.",
  intake: [
    "Business name",
    "City or service area",
    "Website",
    "Google Business Profile link",
    `Up to ${B.searchTerms} services or search terms`,
    "Are you an agency or freelancer? If yes: your agency name and logo",
  ],
  faqs: [
    {
      q: "Does the LLM Boost guarantee that ChatGPT recommends my business?",
      a: "No. No one controls what an AI writes. We guarantee the work listed on this page and a dated before/after measurement of the same grids and questions, per AI engine. AI answers vary between runs, places and time, so both scans are shown side by side with their dates.",
    },
    {
      q: "Which AI assistants do you measure?",
      a: `ChatGPT, Perplexity and Gemini, through their official APIs, on a ${B.aiGrid}×${B.aiGrid} grid across your service area, next to an ${B.mapsGrid}×${B.mapsGrid} Google Maps grid. Claude is not in the grid yet. Its web search uses Brave Search, so we submit your key pages there.`,
    },
    {
      q: "Can my agency resell it?",
      a: "Yes. Buy it as an agency or freelancer and you get the before/after report under your logo, RankbyAI lifetime access, and a resell kit: a pitch email, a teaser and the intake list for your client. You set the price and sell it under your own name.",
    },
    {
      q: "Do you send anything in my name?",
      a: `Only what you approve. We draft up to ${B.pitches} pitches to the editors of pages AI already cites and send each one only after you approve it. Some directories confirm ownership by phone, email or post; we tell you when one needs you. The RankbyAI software itself never contacts businesses.`,
    },
    {
      q: "How long does it take?",
      a: `You get the plan within ${B.planBusinessDays} business days. Listings and pitches run until about day 10, and the re-scan is on day ${B.rescanDays}.`,
    },
  ],
} as const;

const mailto = (subject: string, body: string) =>
  `mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;

/** The intake as an email template: one line per field, to fill in after payment. */
export const llmBoostIntakeMailto = () => mailto("LLM Boost intake", `${LLM_BOOST_PAGE.intake.map((f) => `${f}: `).join("\n")}\n`);

/** Used instead of checkout while no payment link is set. */
export const llmBoostRequestMailto = () =>
  mailto("LLM Boost", `I'd like the LLM Boost (${LLM_BOOST_PAGE.price}).\n\n${LLM_BOOST_PAGE.intake.map((f) => `${f}: `).join("\n")}\n`);
