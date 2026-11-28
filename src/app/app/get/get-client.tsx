"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";

type Product = "pack_25" | "pack_100" | "lifetime";
const PRODUCTS: readonly Product[] = ["pack_25", "pack_100", "lifetime"];

/** Starts the checkout named in ?product= (default: the $19 pack) and sends the browser to Stripe. */
export function GetClient() {
  const [error, setError] = useState<string | null>(null);
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const raw = new URLSearchParams(window.location.search).get("product");
    const product: Product = PRODUCTS.includes(raw as Product) ? (raw as Product) : "pack_25";
    (async () => {
      try {
        let expected: number | undefined;
        if (product === "lifetime") {
          const offer = (await fetch("/api/offer", { cache: "no-store" }).then((r) => r.json())) as { currentPriceUsd?: number; open?: boolean };
          if (!offer.open || !offer.currentPriceUsd) return setError("The lifetime deal is not open right now.");
          expected = Math.round(offer.currentPriceUsd * 100);
        }
        const res = await fetch("/api/checkout", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ product_key: product, expected_price_cents: expected, from_check: true }),
        });
        const json = (await res.json().catch(() => ({}))) as { url?: string; message?: string; error?: string; current_price_cents?: number };
        if (res.ok && json.url) return window.location.assign(json.url);
        if (json.error === "price_changed") return setError("The lifetime price just changed. Open Billing to see the new price.");
        setError(json.message ?? "Checkout could not start. You were not charged.");
      } catch {
        setError("Checkout could not start. You were not charged.");
      }
    })();
  }, []);

  return (
    <div className="mx-auto flex max-w-[560px] flex-col items-start gap-4 pt-10" aria-live="polite">
      {error ? (
        <>
          <h1 className="m-0 text-[30px] leading-[1.1] font-semibold tracking-[-0.03em]">Checkout did not open.</h1>
          <p role="alert" className="m-0 text-[16px] leading-normal text-muted-foreground">{error}</p>
          <Link href="/app/billing" className="text-fg underline underline-offset-2">Open Billing</Link>
        </>
      ) : (
        <>
          <h1 className="m-0 text-[30px] leading-[1.1] font-semibold tracking-[-0.03em]">Opening secure checkout…</h1>
          <p className="m-0 text-[16px] leading-normal text-muted-foreground">Payment is handled by Stripe. You will come back here when it is done.</p>
        </>
      )}
    </div>
  );
}
