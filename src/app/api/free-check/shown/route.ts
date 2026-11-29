import { CHECK_COOKIE, markCompletedShown, readCookie } from "@/lib/free-check-public";

/**
 * Called once a result is on screen. `first` is true exactly once per check, so the page sends the ad
 * conversion (GA4, Google Ads) once, never for a check without a result. No business data in the answer.
 */
export async function POST(request: Request) {
  const shown = await markCompletedShown(readCookie(request.headers.get("cookie"), CHECK_COOKIE)).catch(() => null);
  const headers = { "Cache-Control": "no-store" };
  if (!shown) return Response.json({ first: false }, { status: 404, headers });
  return Response.json(shown, { headers });
}
