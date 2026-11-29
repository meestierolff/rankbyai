import { checkSummary } from "@/components/report/check-summary";
import { isDatabaseConfigured } from "@/lib/db/clients";
import { CHECK_COOKIE, loadPublicCheck, readCookie } from "@/lib/free-check-public";

/**
 * The cookie holder's free check, for the homepage: its state and, once done, the result summary
 * (components/report/check-summary). Only the browser that holds the check's secret cookie can read it.
 */
export async function GET(request: Request) {
  const headers = { "Cache-Control": "private, no-store" };
  if (!isDatabaseConfigured()) return Response.json({ state: "none" }, { headers });
  const state = await loadPublicCheck(readCookie(request.headers.get("cookie"), CHECK_COOKIE)).catch(() => null);
  if (!state) return Response.json({ state: "error", message: "Free checks are not available right now." }, { status: 503, headers });
  switch (state.kind) {
    case "done": return Response.json({ state: "done", summary: checkSummary(state.view) }, { headers });
    case "pending": return Response.json({ state: "pending", business: state.businessName }, { headers });
    case "waiting": return Response.json({ state: "waiting", business: state.businessName, message: state.message }, { headers });
    case "failed": return Response.json({ state: "failed", message: state.message }, { headers });
    default: return Response.json({ state: "none" }, { headers });
  }
}
