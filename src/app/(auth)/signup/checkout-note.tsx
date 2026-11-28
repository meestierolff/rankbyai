"use client";

import { useEffect, useState } from "react";

/**
 * Shown above the Google button when sign-up is a step on the way to checkout (the buttons under a
 * free-check result): what happens next, so the page does not read like a detour.
 */
export function CheckoutNote() {
  const [product, setProduct] = useState<string | null>(null);
  useEffect(() => {
    const next = new URLSearchParams(window.location.search).get("next") ?? "";
    const m = next.match(/^\/app\/get\?product=(pack_25|pack_100|lifetime)$/);
    const t = setTimeout(() => setProduct(m ? m[1] : null), 0);
    return () => clearTimeout(t);
  }, []);
  if (!product) return null;
  return (
    <p role="note" className="m-0 rounded-lg border border-border px-3 py-2 text-[14px] leading-normal text-muted-foreground">
      <span className="text-fg">One step before checkout.</span>{" "}
      {product === "lifetime"
        ? "After you sign in, secure checkout by Stripe opens. The business you just checked is added to your account."
        : "After you sign in, secure checkout by Stripe opens. Once paid, the full grid for the business you just checked starts on our keys: no API keys to set up."}
    </p>
  );
}
