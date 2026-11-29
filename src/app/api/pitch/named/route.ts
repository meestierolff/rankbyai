import { after } from "next/server";
import { z } from "zod";
import { err, json, withSession } from "@/lib/api";
import { addNamedSlot, chainPitchRun, runPitchPlan } from "@/lib/pitch/deliver";

const Body = z.object({ name: z.string().trim().min(2).max(120), city: z.string().trim().min(2).max(120), niche: z.string().trim().max(80).optional() });

/** The agency names a business for one of this month's reports: no screen, the report is built directly. */
export async function POST(request: Request) {
  return withSession(async (ctx) => {
    if (ctx.role !== "owner") return err(403, "forbidden", "Only the workspace owner can add reports.");
    const parsed = Body.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return err(400, "invalid_body", "Enter the business name and its city.");
    const r = await addNamedSlot(ctx.workspace.id, parsed.data);
    if (!r.ok) return err(r.status, "not_added", r.message);
    const workspaceId = ctx.workspace.id;
    after(async () => {
      const run = await runPitchPlan(workspaceId, 240_000).catch(() => null);
      if (run?.more && run.progressed) await chainPitchRun(workspaceId, 0);
    });
    return json({ ok: true, slot_id: r.slotId });
  });
}
