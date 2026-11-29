import { after } from "next/server";
import { err, withSession } from "@/lib/api";
import { dbAdmin } from "@/lib/db/clients";
import { FIRST_GRID_COOKIE, FIRST_GRID_LABEL, parseFirstGridCookie, readCookie } from "@/lib/free-check-public";
import { resolveCredentials } from "@/lib/keys";
import { ENGINES } from "@/lib/pricing-constants";
import { createScan, processScan } from "@/lib/scans/engine";

export const maxDuration = 300;

/**
 * "Full grid for this business, $19, no API keys": after the pack is paid, the business from the
 * visitor's free check (copied into this workspace at checkout, remembered in an httpOnly cookie) gets
 * a 5×5 AI grid on every engine with a house key and a 7×7 Maps grid, at the radius of the free check,
 * on included credits (3 + 1). Idempotent per business.
 */
export async function POST(request: Request) {
  return withSession(async (ctx) => {
    const fg = parseFirstGridCookie(readCookie(request.headers.get("cookie"), FIRST_GRID_COOKIE));
    if (!fg) return err(404, "no_business", "There is no free-check business waiting for a full grid.");
    const admin = dbAdmin();
    const { data: business } = await admin.from("businesses").select("id, name, primary_category").eq("id", fg.businessId).eq("workspace_id", ctx.workspace.id).maybeSingle();
    if (!business) return err(404, "no_business", "That business is not in this workspace.");

    const headers = { "Cache-Control": "no-store", "Set-Cookie": `${FIRST_GRID_COOKIE}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax` };
    const { data: earlier } = await admin.from("scans").select("id").eq("business_id", business.id).eq("label", FIRST_GRID_LABEL).limit(2);
    if (earlier?.length) return Response.json({ ok: true, business_id: business.id, business: business.name, existing: true }, { headers });

    const creds = await resolveCredentials(ctx.workspace.id, "credits");
    const engines = ENGINES.filter((e) => !!creds[e]);
    const common = {
      workspaceId: ctx.workspace.id, plan: ctx.workspace.plan, businessId: business.id, keyword: (business.primary_category ?? "").toLowerCase() || business.name,
      radiusMiles: fg.radiusMiles, funding: "credits" as const, label: FIRST_GRID_LABEL, confirm: true,
    };
    const ai = engines.length ? await createScan({ ...common, spec: { kind: "ai", grid: 5, engines: [...engines] } }) : null;
    if (ai && !ai.ok) return err(ai.status, ai.error, ai.message);
    const maps = await createScan({ ...common, spec: { kind: "maps", grid: 7, mode: "priority" } });
    const ids = [ai, maps].flatMap((r) => (r && r.ok ? [r.scanId] : []));
    if (!ids.length) return err(maps.ok ? 500 : maps.status, maps.ok ? "server_error" : maps.error, maps.ok ? "The grid could not be started." : maps.message);
    after(() => Promise.all(ids.map((id) => processScan(id))));
    return Response.json({ ok: true, business_id: business.id, business: business.name, scan_ids: ids }, { headers });
  });
}
