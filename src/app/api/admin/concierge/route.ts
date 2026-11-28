import { z } from "zod";
import { err, json, withSession } from "@/lib/api";
import { randomToken } from "@/lib/crypto";
import { dbAdmin } from "@/lib/db/clients";
import { publicEnv } from "@/lib/env";
import { attributionForWorkspace, recordEvent } from "@/lib/events";

const Body = z.object({
  /** The report to brand: its link (https://rankbyai.live/r/…) or its slug. Must be in the operator's own workspace. */
  report: z.string().trim().min(12).max(300),
  name: z.string().trim().min(1).max(80),
  color: z.string().trim().regex(/^#[0-9a-fA-F]{6}$/).optional().or(z.literal("")),
  website: z.string().trim().max(300).optional().or(z.literal("")),
  logo_url: z.string().trim().max(500).regex(/^https:\/\/[^\s"'<>]+$/).optional().or(z.literal("")),
});

/**
 * Concierge (operator only): a copy of one of the operator's own reports, branded for a prospect agency
 * (its name, colour, website and logo, no RankbyAI marks), under a new link to attach to a DM. The
 * original link and the workspace's own branding stay as they are.
 */
export async function POST(request: Request) {
  return withSession(async (ctx) => {
    if (!ctx.isAdmin) return err(403, "forbidden", "Operator only.");
    if (ctx.workspace.plan !== "lifetime") return err(403, "lifetime_required", "Branded links need lifetime access.");
    const parsed = Body.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return err(400, "invalid_body", "Give a report link, the agency's name, and optionally a #rrggbb colour, a website and an https logo URL.");
    const b = parsed.data;
    const slug = b.report.match(/(?:\/r\/)?([A-Za-z0-9_-]{12,64})\/?$/)?.[1];
    if (!slug) return err(400, "invalid_report", "That is not a report link.");
    const admin = dbAdmin();
    const { data: source } = await admin.from("reports").select("*").eq("share_slug", slug).eq("workspace_id", ctx.workspace.id).eq("revoked", false).maybeSingle();
    if (!source) return err(404, "not_found", "No live report with that link in your workspace.");
    // Prospect reports only: they are fixed snapshots. A live share link follows the business's latest scans, and
    // regenerating it revokes every share link of that business, which would also kill the branded copy.
    if (source.kind !== "prospect") return err(400, "invalid_report", "Only prospect reports can be branded. Run one under Prospects (named mode), then paste its link.");

    const brand = { name: b.name, color: b.color || null, website: b.website || null, logo_url: b.logo_url || null };
    const newSlug = randomToken(12);
    const { data: copy, error } = await admin.from("reports").insert({
      workspace_id: source.workspace_id, business_id: source.business_id, batch_id: source.batch_id, kind: source.kind, scan_ids: source.scan_ids,
      audit_id: source.audit_id, share_slug: newSlug, opener: source.opener, watermark: false, status: source.status,
      data: { ...(source.data ?? {}), brand_override: brand, concierge_of: source.id },
    }).select("id").single();
    if (error || !copy) return err(500, "server_error", "The branded link could not be created.");
    await recordEvent("report_shared", { key: copy.id, workspaceId: ctx.workspace.id, plan: ctx.workspace.plan, attribution: await attributionForWorkspace(ctx.workspace.id), props: { concierge: true } });
    return json({ ok: true, url: `${publicEnv.siteUrl}/r/${newSlug}`, pitch_image: `${publicEnv.siteUrl}/r/${newSlug}/pitch-image` });
  });
}
