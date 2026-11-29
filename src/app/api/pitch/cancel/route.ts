import { z } from "zod";
import { err, json, withSession } from "@/lib/api";
import { SUPPORT_EMAIL } from "@/lib/copy";
import { dbAdmin } from "@/lib/db/clients";
import { setCancelAtPeriodEnd } from "@/lib/pitch/subscription";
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
    const cancel = parsed.data.resume !== true;
    const r = await setCancelAtPeriodEnd(dbAdmin(), getStripe().subscriptions, ctx.workspace.id, cancel);
    if (!r.ok && r.error === "no_subscription") return err(404, "no_subscription", "This workspace has no pitch plan subscription to change.");
    if (!r.ok) return err(502, "stripe_error", `The plan could not be changed here. Write to ${SUPPORT_EMAIL} and we will do it the same day. Nothing was changed.`);
    const until = new Date(r.periodEnd).toISOString().slice(0, 10);
    return json({
      ok: true,
      cancel_at_period_end: r.cancelAtPeriodEnd,
      message: r.cancelAtPeriodEnd ? `Cancelled. Your plan stays on until ${until}; you will not be charged again.` : "Your plan continues; it renews as usual.",
    });
  });
}
