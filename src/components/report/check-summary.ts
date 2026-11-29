import { placeOf, verdict } from "./derive";
import type { ReportView } from "./types";

/**
 * The free-check result as the homepage shows it, under the form: the gap first (where the business is
 * not named, and who is named instead), what goes well second. Pure, built only from the report view,
 * so the homepage, /free-check and the email say the same thing. No answer text and no sources: the
 * full report on /free-check has those.
 */
export interface CheckSummary {
  business: { name: string; place: string; category: string | null };
  /** Points per side of the grid, and how far out it reaches (miles from the business to the edge). */
  n: number;
  radiusMiles: number | null;
  /** The report's own lead sentence (gap first). */
  headline: string;
  /** Grid points with at least one answer, and those where at least one assistant named the business. */
  points: number;
  pointsNamed: number;
  /** Per assistant: the points where it named the business, of the points it answered. */
  engines: { label: string; named: number; answered: number }[];
  /** Up to three other businesses the assistants named, by points. */
  instead: { name: string; points: number }[];
  maps: { keyword: string | null; top3: number; done: number; pinRank: number | null } | null;
  /** The grid, north row first: how many assistants named the business at each point, and the Maps rank there. */
  cells: { row: number; col: number; named: number; answered: number; mapsRank: number | null; mapsDone: boolean }[];
}

export function checkSummary(view: ReportView): CheckSummary {
  const ai = view.ai;
  const maps = view.maps;
  const n = ai?.n ?? maps?.n ?? 1;
  const middle = Math.floor((n * n) / 2);
  const mapsAt = new Map((maps?.points ?? []).map((p) => [p.idx, p]));
  const cells = (ai?.points ?? maps?.points ?? []).map((p) => {
    const results = "results" in p ? p.results : [];
    const m = mapsAt.get(p.idx);
    return {
      row: p.row, col: p.col,
      named: results.filter((r) => r.state === "named").length,
      answered: results.filter((r) => r.state !== "no_answer").length,
      mapsRank: m?.state === "done" ? m.rank : null,
      mapsDone: m?.state === "done",
    };
  });
  const pin = maps?.single ? maps.single.rank : (mapsAt.get(middle)?.state === "done" ? (mapsAt.get(middle)!.rank ?? null) : null);
  return {
    business: { name: view.business.name, place: placeOf(view), category: view.business.category },
    n,
    radiusMiles: ai?.radiusMiles ?? maps?.radiusMiles ?? null,
    headline: verdict(view),
    points: ai?.pointsChecked ?? 0,
    pointsNamed: ai?.pointsMentioned ?? 0,
    engines: (ai?.engines ?? []).filter((e) => e.available).map((e) => ({ label: e.label, named: e.mentioned, answered: e.done })),
    instead: (ai?.recommended ?? []).filter((r) => !r.you && r.points > 0).slice(0, 3).map((r) => ({ name: r.name, points: r.points })),
    maps: maps ? { keyword: maps.keyword, top3: maps.top3Points, done: maps.pointsDone, pinRank: pin } : null,
    cells,
  };
}
