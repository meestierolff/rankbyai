/**
 * How wide an area each Google Maps lookup searches.
 *
 * A lookup asks Google Maps from the point at a map zoom, with DataForSEO's `search_places` off: only
 * the visible area is searched. Zoom 15 is a few kilometres across. In a dense category that is what
 * a phone shows (dentists 10 miles north of Austin: the same 20 results from 15z down to 13z). In a
 * sparse one, Google returns nothing or a single stray result (one 15z lookup near Cincinnati returned
 * one agency 2,336 miles away), while the Maps app would widen the view until it found some.
 *
 * So a point is asked at zoom 15 first, and asked again over a wider area while Google shows fewer
 * than MAPS_MIN_RESULTS businesses. A point that already shows enough is never widened, so scans of
 * dense areas, and every point that returned a full list before, stay comparable with earlier scans.
 * Measured on 29 Nov 2026 (tests/live/maps-zoom-live.test.ts, docs/vendor-api-notes.md).
 */
export const MAPS_ZOOM_STEPS = [15, 13, 11] as const;
export const MAPS_BASE_ZOOM = MAPS_ZOOM_STEPS[0];
/** Fewer businesses than this in the view: ask again over a wider area. */
export const MAPS_MIN_RESULTS = 3;
/** Most lookups a single point can take (the estimate's upper bound uses it). */
export const MAPS_MAX_LOOKUPS_PER_POINT = MAPS_ZOOM_STEPS.length;

/** The zoom to ask next, or null when this result stands. `zoom` null = a point stored before zoom was recorded (15). */
export function nextZoom(zoom: number | null | undefined, resultCount: number): number | null {
  if (resultCount >= MAPS_MIN_RESULTS) return null;
  const at = MAPS_ZOOM_STEPS.indexOf((zoom ?? MAPS_BASE_ZOOM) as (typeof MAPS_ZOOM_STEPS)[number]);
  return at >= 0 && at < MAPS_ZOOM_STEPS.length - 1 ? MAPS_ZOOM_STEPS[at + 1] : null;
}

/** DataForSEO's answer when the searched area holds no business: a result (nothing here), not a failed lookup. */
export function isNoResults(message: string | null | undefined): boolean {
  return /no search results/i.test(message ?? "");
}

/** True when a stored point was searched over a wider area than the base view. */
export const wasWidened = (zoom: number | null | undefined) => zoom != null && zoom < MAPS_BASE_ZOOM;
