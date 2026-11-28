import { z } from "zod";
import { err, json, withSession } from "@/lib/api";
import { randomToken } from "@/lib/crypto";
import { dbAdmin } from "@/lib/db/clients";
import { attributionForWorkspace, recordEvent } from "@/lib/events";
import { canUseApp } from "@/lib/plan-access";

async function ownedBusiness(workspaceId: string, rawId: string) {
  const id = z.uuid().safeParse(rawId);
  if (!id.success) return null;
  const { data } = await dbAdmin().from("businesses").select("id").eq("id", id.data).eq("workspace_id", workspaceId).maybeSingle();
  return data;
}

/**
 * Create the business's live share link, or regenerate it (the old link stops working).
 * Slugs are 16 random URL-safe characters: unguessable, never indexed.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return withSession(async (ctx) => {
    const admin = dbAdmin();
    if (ctx.workspace.plan !== "lifetime") {
      const { data: balance } = await admin.rpc("credit_balance", { p_workspace_id: ctx.workspace.id });
      if (!canUseApp(ctx.workspace.plan, Number(balance ?? 0))) return err(403, "lifetime_required", "Share links need lifetime access or included scan credits.");
    }
    const business = await ownedBusiness(ctx.workspace.id, (await params).id);
    if (!business) return err(404, "not_found", "Unknown business.");
    await admin.from("reports").update({ revoked: true, updated_at: new Date().toISOString() }).eq("business_id", business.id).eq("kind", "share").eq("revoked", false);
    const slug = randomToken(12);
    const { data: report, error } = await admin.from("reports").insert({ workspace_id: ctx.workspace.id, business_id: business.id, kind: "share", share_slug: slug, status: "ready" }).select("id").single();
    if (error || !report) return err(500, "server_error", "The share link could not be created.");
    await recordEvent("report_shared", { key: report.id, workspaceId: ctx.workspace.id, plan: ctx.workspace.plan, attribution: await attributionForWorkspace(ctx.workspace.id), headers: request.headers });
    return json({ ok: true, slug });
  });
}

/** Revoke the share link: /r/{slug} returns 404 from now on. */
export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  return withSession(async (ctx) => {
    const business = await ownedBusiness(ctx.workspace.id, (await params).id);
    if (!business) return err(404, "not_found", "Unknown business.");
    const { error } = await dbAdmin().from("reports").update({ revoked: true, updated_at: new Date().toISOString() }).eq("business_id", business.id).eq("kind", "share").eq("revoked", false);
    return error ? err(500, "server_error", "The link could not be revoked.") : json({ ok: true });
  });
}
