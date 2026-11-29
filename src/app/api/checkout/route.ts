import { z } from "zod";
import { getSessionContext } from "@/lib/auth";
import { MissingEnvError, publicEnv, stripeEnv } from "@/lib/env";
import { dbAdmin } from "@/lib/db/clients";
import { getStripe } from "@/lib/stripe";
import { startCheckout } from "@/lib/checkout";
import { checkoutOpen, packsOpen, pitchPlanOpen } from "@/lib/availability";
import { attributionForWorkspace, attributionFromHeaders, recordEvent } from "@/lib/events";
import { CHECK_COOKIE, claimCheckBusiness, firstGridCookieLine, readCookie } from "@/lib/free-check-public";

const Body = z.object({
  product_key: z.enum(["lifetime", "pack_25", "pack_100", "pitch_10", "pitch_30"]),
  expected_price_cents: z.number().int().positive().optional(),
  /** Started from a free-check result: copy that business into this workspace for the first grid. */
  from_check: z.boolean().optional(),
});

export async function POST(request: Request) {
  const ctx = await getSessionContext();
  if (!ctx) return Response.json({ error: "unauthorized", message: "Sign in first." }, { status: 401 });
  if (!ctx.user.email || !ctx.user.emailVerified) {
    return Response.json({ error: "email_unverified", message: "Verify your email first." }, { status: 403 });
  }

  const parsed = Body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "invalid_body", message: "product_key is required." }, { status: 400 });

  try {
    const env = stripeEnv.get();
    // Closed unless the key matches this site (live on production, test elsewhere) AND the webhook
    // that delivers the purchase is configured. Otherwise someone could pay and receive nothing.
    if (!checkoutOpen()) {
      return Response.json({ error: "payments_not_open", message: "Checkout is not open yet. Nothing was charged." }, { status: 503 });
    }
    const pitch = parsed.data.product_key === "pitch_10" || parsed.data.product_key === "pitch_30";
    if (pitch && !pitchPlanOpen()) {
      return Response.json({ error: "plan_not_open", message: "The pitch plan is not on sale yet. Nothing was charged." }, { status: 503 });
    }
    if (!pitch && parsed.data.product_key !== "lifetime" && !packsOpen()) {
      return Response.json({ error: "packs_not_open", message: "Scan packs are not open yet. Nothing was charged." }, { status: 503 });
    }
    const result = await startCheckout(
      {
        userId: ctx.user.id,
        email: ctx.user.email,
        workspaceId: ctx.workspace.id,
        workspacePlan: ctx.workspace.plan,
        stripeCustomerId: ctx.workspace.stripe_customer_id,
        productKey: parsed.data.product_key,
        expectedPriceCents: parsed.data.expected_price_cents,
      },
      {
        admin: dbAdmin(),
        stripe: getStripe(),
        siteUrl: publicEnv.siteUrl,
        products: {
          lifetimeProductId: env.STRIPE_PRODUCT_LIFETIME,
          pack25PriceId: env.STRIPE_PRICE_PACK_25,
          pack100PriceId: env.STRIPE_PRICE_PACK_100,
          pitch10PriceId: env.STRIPE_PRICE_PITCH_10,
          pitch30PriceId: env.STRIPE_PRICE_PITCH_30,
        },
      },
    );
    const extraHeaders = new Headers({ "Cache-Control": "no-store" });
    if (result.status === 200 && parsed.data.from_check) {
      const claimed = await claimCheckBusiness(readCookie(request.headers.get("cookie"), CHECK_COOKIE), ctx.workspace.id).catch(() => null);
      if (claimed) extraHeaders.append("Set-Cookie", firstGridCookieLine(claimed.businessId, claimed.radiusMiles, new URL(request.url).protocol === "https:"));
    }
    if (result.status === 200) {
      await recordEvent("checkout_started", {
        key: result.body.session_id, workspaceId: ctx.workspace.id, plan: parsed.data.product_key, amountCents: result.body.price_cents,
        attribution: attributionFromHeaders(request.headers) ?? (await attributionForWorkspace(ctx.workspace.id)), headers: request.headers,
      });
    }
    return Response.json(result.body, { status: result.status, headers: extraHeaders });
  } catch (err) {
    if (err instanceof MissingEnvError) {
      return Response.json(
        { error: "payments_not_open", message: "Checkout is not open yet. Nothing was charged." },
        { status: 503 },
      );
    }
    console.error("[checkout] unexpected error");
    return Response.json({ error: "server_error", message: "Something went wrong. You were not charged." }, { status: 500 });
  }
}
