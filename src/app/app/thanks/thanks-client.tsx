"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { ctaClass } from "@/components/brand/primitives";
import { reportConversion } from "@/lib/conversions";

interface Order { id: string; product_key: string; ladder_seat: number | null; amount_cents: number; tax_cents: number; currency: string }

const ITEM_NAME: Record<string, string> = { lifetime: "RankbyAI lifetime access", pack_25: "RankbyAI 25 scan credits", pack_100: "RankbyAI 100 scan credits", pitch_10: "RankbyAI Pitch 10 (monthly)", pitch_30: "RankbyAI Pitch 30 (monthly)" };

/** Polls until the Stripe webhook has written the order. Access is granted by the webhook only. */
export function ThanksClient() {
  const [order, setOrder] = useState<Order | null>(null);
  // A pack bought from a free-check result: the full grid for that business starts here.
  const [grid, setGrid] = useState<{ businessId: string; business: string } | null>(null);
  const [slow, setSlow] = useState(false);

  useEffect(() => {
    const sessionId = new URLSearchParams(window.location.search).get("session_id");
    if (!sessionId) {
      const t = setTimeout(() => setSlow(true), 0);
      return () => clearTimeout(t);
    }
    let stop = false;
    let tries = 0;
    const tick = async () => {
      if (stop) return;
      tries++;
      try {
        const res = await fetch(`/api/orders/status?session_id=${encodeURIComponent(sessionId)}`, { cache: "no-store" });
        const json = (await res.json()) as { ready: boolean; order?: Order };
        if (json.ready && json.order) {
          const o = json.order;
          setOrder(o);
          if (o.product_key === "pack_25" || o.product_key === "pack_100") {
            const fg = await fetch("/api/first-grid", { method: "POST", cache: "no-store" })
              .then((r) => (r.ok ? (r.json() as Promise<{ business_id?: string; business?: string }>) : null))
              .catch(() => null);
            if (fg?.business_id) setGrid({ businessId: fg.business_id, business: fg.business ?? "your business" });
          }
          // Once per order (the server decides): a reload of this page reports nothing again.
          const claim = await fetch("/api/conversions/purchase", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ order_id: o.id }) })
            .then((r) => (r.ok ? (r.json() as Promise<{ first?: boolean }>) : null))
            .catch(() => null);
          if (claim?.first) {
            const value = o.amount_cents / 100;
            reportConversion("purchase", {
              value, tax: (o.tax_cents ?? 0) / 100, currency: (o.currency || "usd").toUpperCase(), transactionId: o.id,
              items: [{ item_id: o.product_key, item_name: ITEM_NAME[o.product_key] ?? o.product_key, price: value, quantity: 1 }],
            });
          }
          return;
        }
      } catch {}
      if (tries > 20) setSlow(true);
      if (tries < 90) setTimeout(tick, 2000);
    };
    void tick();
    return () => { stop = true; };
  }, []);

  if (order && grid) {
    return (
      <div className="mx-auto flex max-w-[560px] flex-col items-start gap-5 pt-10">
        <span className="font-mono text-[13px] text-g1">Payment confirmed</span>
        <h1 className="m-0 text-[40px] leading-[1.05] font-semibold tracking-[-0.04em]">The full grid for {grid.business} is running.</h1>
        <p className="m-0 text-[16px] leading-normal text-muted-foreground">
          A 5×5 AI grid on ChatGPT, Perplexity and Gemini and a 7×7 Google Maps grid, on the area of your free check. It uses 4 of your credits and takes a few minutes. No API keys needed.
        </p>
        <a href={`/app/businesses/${grid.businessId}`} className={ctaClass("md")}><span>Watch the results come in</span><span aria-hidden>→</span></a>
      </div>
    );
  }
  if (order && (order.product_key === "pitch_10" || order.product_key === "pitch_30")) {
    return (
      <div className="mx-auto flex max-w-[560px] flex-col items-start gap-5 pt-10">
        <span className="font-mono text-[13px] text-g1">Payment confirmed</span>
        <h1 className="m-0 text-[40px] leading-[1.05] font-semibold tracking-[-0.04em]">Your pitch plan is on.</h1>
        <p className="m-0 text-[16px] leading-normal text-muted-foreground">Finish the setup once: the services your clients offer, your city and your brand. The first reports arrive within a day, a few a day after that. A receipt is on its way by email.</p>
        <a href="/app/pitch" className={ctaClass("md")}><span>Finish the setup</span><span aria-hidden>→</span></a>
      </div>
    );
  }
  if (order) {
    const lifetime = order.product_key === "lifetime";
    return (
      <div className="mx-auto flex max-w-[560px] flex-col items-start gap-5 pt-10">
        <span className="font-mono text-[13px] text-g1">Payment confirmed</span>
        <h1 className="m-0 text-[40px] leading-[1.05] font-semibold tracking-[-0.04em]">
          {lifetime ? `You're in. Lifetime seat #${order.ladder_seat}.` : "Your scan credits are ready."}
        </h1>
        <p className="m-0 text-[16px] leading-normal text-muted-foreground">
          {lifetime ? "Next: add your API keys, add a business, and run your first AI check. A receipt is on its way by email." : "Credits never expire. Use them for AI grids, Maps grids, audits and prospect reports."}
        </p>
        <a href={lifetime ? "/app/settings/keys" : "/app"} className={ctaClass("md")}><span>{lifetime ? "Add your API keys" : "Open the dashboard"}</span><span aria-hidden>→</span></a>
      </div>
    );
  }
  return (
    <div className="mx-auto flex max-w-[560px] flex-col items-start gap-4 pt-10" aria-live="polite">
      <h1 className="m-0 text-[32px] leading-[1.1] font-semibold tracking-[-0.03em]">Confirming your payment…</h1>
      <p className="m-0 text-[16px] leading-normal text-muted-foreground">This usually takes a few seconds. Keep this page open.</p>
      {slow ? (
        <p className="m-0 text-[14px] leading-normal text-dim">
          Taking longer than usual. If you paid, your access will appear on the <Link href="/app/billing" className="underline underline-offset-2">Billing page</Link> shortly; if it does not, email us and we will sort it out.
        </p>
      ) : null}
    </div>
  );
}
