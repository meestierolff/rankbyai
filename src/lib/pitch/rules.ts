/**
 * Pitch plan rules (conversion brief 2b, 29 Nov 2026). Pure and client-safe: the delivery engine
 * (lib/pitch/deliver), the app page and the tests share them.
 *
 * Every month the plan delivers a fixed number of white-label prospect reports. An automatic report is
 * for a local business that passed a cheap screen for a visible gap; the agency may also name a
 * business itself for any report of the month. Unused reports roll over one month.
 */

export const PITCH_TIERS = {
  pitch_10: { reports: 10, priceUsd: 49, label: "Pitch 10" },
  pitch_30: { reports: 30, priceUsd: 99, label: "Pitch 30" },
} as const;
export type PitchTier = keyof typeof PITCH_TIERS;
export const isPitchTier = (v: unknown): v is PitchTier => typeof v === "string" && v in PITCH_TIERS;

/** Hard cost cap per delivered report on our keys, screening of the businesses that did not pass included. */
export const PITCH_SLOT_CAP_USD = 0.75;
/** Miles from each business to the edge of its report's grids. */
export const PITCH_RADII = [5, 10, 15, 25] as const;
export const PITCH_DEFAULT_RADIUS = 10;
export const PITCH_MAX_NICHES = 3;

/** Reports started per UTC day: a month's reports arrive over about five days, and one plan never takes a day's capacity. */
export const perDay = (reportsPerMonth: number): number => Math.max(1, Math.ceil(reportsPerMonth / 5));

/** Report statuses that use up the month: delivered, or still being made. 'unfilled' and 'failed' do not. */
export const SLOT_STATUSES_USING = ["queued", "screening", "building", "delivered"] as const;

/** Reports still open this month. `used` = delivered plus those still being made. */
export const available = (p: { reportsPerMonth: number; rollover: number; used: number }): number => Math.max(0, p.reportsPerMonth + p.rollover - p.used);

/**
 * Reports carried into the next month. A month's reports roll over one month only, and the reports
 * used in a month take the carried-over ones first, so at most one month's worth carries.
 */
export const rolloverAfter = (p: { reportsPerMonth: number; rollover: number; used: number }): number =>
  Math.max(0, p.reportsPerMonth - Math.max(0, p.used - p.rollover));

/** The same day of the next month, or its last day when the month is shorter (31 Jan → 28/29 Feb). */
export function addMonth(d: Date): Date {
  const y = d.getUTCFullYear();
  const m = d.getUTCMonth() + 1;
  const lastDay = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m, Math.min(d.getUTCDate(), lastDay), d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds()));
}

// ───────────────────────── who is worth a pitch ─────────────────────────

/**
 * "A solid business": established and well reviewed, with a website (the report's audit reads it,
 * and the agency has something to sell into). Read from the search results, at no cost.
 */
export const SOLID = { minRating: 4.0, minReviews: 10 } as const;
export const isSolid = (c: { rating: number | null; reviews: number | null; website: string | null; cid: string | null }): boolean =>
  !!c.cid && !!c.website && (c.rating ?? 0) >= SOLID.minRating && (c.reviews ?? 0) >= SOLID.minReviews;

/**
 * A visible gap, from the screen (a Maps 3×3 at the plan's radius, then one AI point where Maps was weakest):
 * - Maps: out of the top 3 at MAPS_OUTER_MISSES or more of the 8 points a few miles out; or
 * - AI: named by at most AI_NAMED_MAX of the assistants that answered there (at least two must answer).
 */
export const GAP = { mapsOuterMisses: 3, aiNamedMax: 1 } as const;

export interface ScreenEvidence {
  /** Ranks at the 8 outer points of the Maps 3×3; null = not in the top 20 there. Empty when the Maps screen failed. */
  mapsOuter: (number | null)[];
  /** The AI point: how many assistants answered and how many named the business. Null when not asked or failed. */
  ai: { answered: number; named: number; engines: string[]; namedBy: string[]; instead: string | null } | null;
}

export interface GapVerdict {
  passed: boolean;
  maps: boolean;
  ai: boolean;
  /** Outer points where the business is out of the Maps top 3. */
  mapsOuterMisses: number;
  /** One factual line for the agency, e.g. "Out of the Maps top 3 at 5 of 8 points 10 miles out; named by 1 of 3 assistants there." */
  summary: string;
}

export function gapVerdict(e: ScreenEvidence, radiusMiles: number): GapVerdict {
  const misses = e.mapsOuter.filter((r) => r == null || r > 3).length;
  const maps = e.mapsOuter.length > 0 && misses >= GAP.mapsOuterMisses;
  const ai = !!e.ai && e.ai.answered >= 2 && e.ai.named <= GAP.aiNamedMax;
  const parts: string[] = [];
  if (e.mapsOuter.length) parts.push(`out of the Google Maps top 3 at ${misses} of ${e.mapsOuter.length} points ${radiusMiles} miles out`);
  if (e.ai) parts.push(`named by ${e.ai.named} of ${e.ai.answered} AI assistants at the weakest of those points${e.ai.instead ? `, which named ${e.ai.instead} instead` : ""}`);
  const summary = parts.length ? `${parts.join("; ")}.`.replace(/^./, (c) => c.toUpperCase()) : "Not screened.";
  return { passed: maps || ai, maps, ai, mapsOuterMisses: misses, summary };
}
