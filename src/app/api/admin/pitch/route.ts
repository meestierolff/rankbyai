import { z } from "zod";
import { err, json, withSession } from "@/lib/api";
import { dbAdmin } from "@/lib/db/clients";
import { enablePitchPlan, endPitchPlan } from "@/lib/pitch/deliver";

const Body = z.object({
  /** The workspace owner's sign-in email. */
  email: z.email().max(200),
  action: z.enum(["enable", "end"]),
  tier: z.enum(["pitch_10", "pitch_30"]).optional(),
});

/**
 * Operator only: switch a pitch plan on for a workspace (before subscriptions are on sale), or end it.
 * The month starts when it is switched on; reports already delivered keep their links and brand.
 */
export async function POST(request: Request) {
  return withSession(async (ctx) => {
    if (!ctx.isAdmin) return err(403, "forbidden", "Operator only.");
    const parsed = Body.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return err(400, "invalid_body", "Give the owner's email, the action and, to switch on, a tier.");
    const b = parsed.data;
    const admin = dbAdmin();
    const { data: profile } = await admin.from("profiles").select("id").ilike("email", b.email).maybeSingle<{ id: string }>();
    if (!profile) return err(404, "not_found", "No account with that email.");
    const { data: ws } = await admin.from("workspaces").select("id").eq("owner_id", profile.id).order("created_at").limit(1).maybeSingle<{ id: string }>();
    if (!ws) return err(404, "not_found", "That account has no workspace.");
    if (b.action === "end") {
      await endPitchPlan(ws.id);
      return json({ ok: true, workspace_id: ws.id, status: "canceled" });
    }
    if (!b.tier) return err(400, "invalid_body", "Choose a tier.");
    await enablePitchPlan({ workspaceId: ws.id, tier: b.tier, source: "admin" });
    return json({ ok: true, workspace_id: ws.id, status: "active", tier: b.tier });
  });
}
