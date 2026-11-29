import { z } from "zod";
import { err, json, withSession } from "@/lib/api";
import { SUPPORT_EMAIL } from "@/lib/copy";
import { dbAdmin } from "@/lib/db/clients";
import { getPitchPlan } from "@/lib/pitch/deliver";
import { getStripe } from "@/lib/stripe";

const Body = z.object({ resume: z.boolean().optional() });

/**
 * Cancel the pitch plan's subscription at the end of the month paid for (or take the cancellation back).
 * Stripe stops billing; the plan keeps delivering until then, and delivered reports keep their links.
 * Needs write access to subscriptions on the Stripe key (docs/SETUP.md). When Stripe refuses, nothing
 * changes here and the agency is told to write to us: a cancellation is never shown as done when it is not.
 */
export async function POST(request: Request) {
  return withSession(async (ctx) => {
    if (ctx.role !== "owner") return err(403, "forbidden", "Only the workspace owner can cancel the plan.");
    const parsed = Body.safeParse((await request.json().catch(() => ({}))) ?? {});
    if (!parsed.success) return err(400, "invalid_body", "Unknown request.");
    const resume = parsed.data.resume === true;
    const plan = await getPitchPlan(ctx.workspace.id);
    if (!plan || plan.source !== "stripe" || !plan.stripe_subscription_id || plan.status === "canceled") return err(404, "no_subscription", "This workspace has no pitch plan subscription to change.");
    try {
      await getStripe().subscriptions.update(plan.stripe_subscription_id, { cancel_at_period_end: !resume }, { idempotencyKey: `pitch-cancel:${plan.stripe_subscription_id}:${resume ? "resume" : "cancel"}:${plan.period_start}` });
    } catch {
      return err(502, "stripe_error", `The plan could not be changed here. Write to ${SUPPORT_EMAIL} and we will do it the same day. Nothing was changed.`);
    }
    await dbAdmin().from("pitch_plans").update({ cancel_at_period_end: !resume, updated_at: new Date().toISOString() }).eq("workspace_id", ctx.workspace.id);
    const until = new Date(plan.period_end).toISOString().slice(0, 10);
    return json({ ok: true, cancel_at_period_end: !resume, message: resume ? "Your plan continues; it renews as usual." : `Cancelled. Your plan stays on until ${until}; you will not be charged again.` });
  });
}
