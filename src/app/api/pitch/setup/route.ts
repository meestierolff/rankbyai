import { after } from "next/server";
import { err, json, withSession } from "@/lib/api";
import { chainPitchRun, getPitchPlan, runPitchPlan, saveSetup, validateSetup } from "@/lib/pitch/deliver";

/** The agency's pitch plan setup (once): services, area, radius and the brand on every report. Starts the month's first reports. */
export async function POST(request: Request) {
  return withSession(async (ctx) => {
    if (ctx.role !== "owner") return err(403, "forbidden", "Only the workspace owner can change the plan.");
    const plan = await getPitchPlan(ctx.workspace.id);
    if (!plan || plan.status !== "active") return err(403, "no_plan", "This needs an active pitch plan.");
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    const v = validateSetup(body ?? {});
    if (!v.ok) return err(400, "invalid_setup", v.message);
    if (!(await saveSetup(ctx.workspace.id, v.value))) return err(500, "server_error", "The setup could not be saved.");
    const workspaceId = ctx.workspace.id;
    after(async () => {
      const r = await runPitchPlan(workspaceId, 240_000).catch(() => null);
      if (r?.more && r.progressed) await chainPitchRun(workspaceId, 0);
    });
    return json({ ok: true });
  });
}
