import { timingSafeEqual } from "node:crypto";
import { after } from "next/server";
import { cronEnv } from "@/lib/env";
import { chainPitchRun, runPitchPlan } from "@/lib/pitch/deliver";

export const maxDuration = 300;

/**
 * One pitch plan run in its own invocation (lib/pitch/deliver chainPitchRun, and the daily cron).
 * Same secret as the cron. Answers 202 at once; the run happens afterwards and, while screening or
 * named reports are left and it moved something, starts the next run itself.
 */
export async function POST(request: Request) {
  if (!cronEnv.isConfigured()) return Response.json({ error: "cron_not_configured" }, { status: 503 });
  const given = Buffer.from(request.headers.get("authorization") ?? "");
  const expected = Buffer.from(`Bearer ${cronEnv.get().CRON_SECRET}`);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return Response.json({ error: "forbidden" }, { status: 403 });
  const sp = new URL(request.url).searchParams;
  const workspaceId = sp.get("workspace") ?? "";
  if (!/^[0-9a-f-]{36}$/.test(workspaceId)) return Response.json({ error: "bad_workspace" }, { status: 400 });
  const depth = Math.max(0, Math.min(100, Number(sp.get("depth") ?? 0) || 0));
  after(async () => {
    const r = await runPitchPlan(workspaceId, 240_000).catch(() => null);
    if (r?.more && r.progressed) await chainPitchRun(workspaceId, depth);
  });
  return Response.json({ accepted: true }, { status: 202 });
}
