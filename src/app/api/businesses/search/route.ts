import { z } from "zod";
import { err, json, withSession } from "@/lib/api";
import { DEFAULT_COUNTRY, isCountryCode } from "@/lib/countries";
import { logHouseSpend } from "@/lib/cost-guard";
import { dbAdmin } from "@/lib/db/clients";
import { resolveCredentials } from "@/lib/keys";
import { canUseApp } from "@/lib/plan-access";
import { isMockMode } from "@/lib/mock";
import { DATAFORSEO_MAPS_PER_POINT } from "@/lib/pricing-constants";
import { mapsLive } from "@/lib/providers/dataforseo";
import { mockBusinessSearch } from "@/lib/providers/mock-data";
import { ProviderError } from "@/lib/providers/types";

const Query = z.object({
  q: z.string().trim().min(2).max(120),
  city: z.string().trim().max(120).optional(),
  country: z.string().trim().toUpperCase().refine(isCountryCode).default(DEFAULT_COUNTRY),
});

/** Searches a day on our DataForSEO key for one workspace without its own login (a scan pack). */
const HOUSE_SEARCHES_PER_DAY = 30;

/**
 * Find a Google listing by name (+ city): one live Maps lookup. On the workspace's own DataForSEO key
 * when it has one (lifetime), otherwise on ours while it has included scan credits, so a pack buyer
 * can add a business without ever seeing an API key field. Our lookups are rate limited per workspace
 * and logged as house spend; they take no credit (a credit pays for the scan that follows).
 */
export async function GET(request: Request) {
  return withSession(async (ctx) => {
    const sp = new URL(request.url).searchParams;
    const parsed = Query.safeParse({ q: sp.get("q") ?? "", city: sp.get("city") ?? undefined, country: sp.get("country") || undefined });
    if (!parsed.success) {
      const countryOnly = parsed.error.issues.every((i) => i.path[0] === "country");
      return err(400, countryOnly ? "invalid_country" : "invalid_query", countryOnly ? "Choose a country from the list." : "Type at least 2 characters.");
    }
    const admin = dbAdmin();
    const { data: balance } = await admin.rpc("credit_balance", { p_workspace_id: ctx.workspace.id });
    const credits = Number(balance ?? 0);
    if (!canUseApp(ctx.workspace.plan, credits)) return err(403, "lifetime_required", "Searching listings needs lifetime access or included scan credits.");
    const keyword = [parsed.data.q, parsed.data.city].filter(Boolean).join(" ");
    if (isMockMode()) return json({ results: mockBusinessSearch(parsed.data.q), cost_usd: 0, mock: true });

    const own = ctx.workspace.plan === "lifetime" ? (await resolveCredentials(ctx.workspace.id, "byok")).dataforseo : null;
    let login = own;
    if (!login) {
      if (credits <= 0) return err(400, "missing_key", "Add your DataForSEO login in Settings → API keys to search Google listings, or buy a scan pack.");
      const { data: allowed, error } = await admin.rpc("rate_limit_hit", { p_key: `biz_search:house:${ctx.workspace.id}`, p_window_seconds: 86_400, p_limit: HOUSE_SEARCHES_PER_DAY });
      if (error) return err(503, "rate_limit_unavailable", "Try again in a moment.");
      if (allowed !== true) return err(429, "rate_limited", "You have used today's listing searches. Try again tomorrow.");
      login = (await resolveCredentials(ctx.workspace.id, "credits")).dataforseo;
      if (!login) return err(503, "unavailable", "Listing search is not available right now.");
    }
    try {
      const r = await mapsLive(login, { keyword, country: parsed.data.country, depth: 20 });
      if (!own) await logHouseSpend("credits", null, { dataforseo: r.costUsd }, { workspaceId: ctx.workspace.id, ref: "business_search" });
      return json({ results: r.items.slice(0, 10), cost_usd: own ? (r.costUsd ?? DATAFORSEO_MAPS_PER_POINT.live) : 0 });
    } catch (e) {
      return err(502, "provider_error", e instanceof ProviderError ? `DataForSEO: ${e.message}` : "The search failed. Try again.");
    }
  });
}
