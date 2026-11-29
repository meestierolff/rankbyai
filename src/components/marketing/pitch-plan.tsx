import Link from "next/link";
import { ctaClass } from "@/components/brand/primitives";
import { PITCH_TIERS } from "@/lib/pitch/rules";

/**
 * The pitch plan on the pricing page, shown only while it is on sale (lib/availability pitchPlanOpen).
 * The lifetime deal stays on sale next to it until it closes.
 */
export function PitchPlanBand() {
  return (
    <section aria-labelledby="pitch-plan" className="container-lp py-12">
      <div className="rounded-[18px] border border-lp-line bg-lp-surface p-[clamp(20px,4vw,36px)]">
        <h2 id="pitch-plan" className="m-0 text-[28px] leading-tight font-semibold tracking-[-0.03em]">Pitch plan: ready-to-send prospect reports, every month</h2>
        <p className="mt-3 mb-0 max-w-[720px] text-[16px] leading-normal text-lp-muted">
          Tell us your services, city and brand once. Every month we find local businesses with a visible gap (left out by ChatGPT, Perplexity or Gemini, or out of the Google Maps top 3 a few miles out) and send you white-label reports with a short teaser email. You send them; we never contact anyone. Swap any report for a business you name. Unused reports roll over one month.
        </p>
        <div className="mt-6 flex flex-wrap gap-3">
          {Object.values(PITCH_TIERS).map((t) => (
            <div key={t.label} className="flex min-w-[220px] flex-col gap-1 rounded-[14px] border border-lp-line px-5 py-4">
              <span className="text-[15px] text-lp-muted">{t.label}</span>
              <span className="text-[26px] font-semibold">${t.priceUsd}<span className="text-[15px] font-normal text-lp-muted"> / month</span></span>
              <span className="text-[14px] text-lp-muted">{t.reports} reports a month</span>
            </div>
          ))}
        </div>
        <div className="mt-6 flex flex-wrap items-center gap-4">
          <Link href="/signup?next=/app/pitch" className={ctaClass("md")}><span>Start the pitch plan</span><span aria-hidden>→</span></Link>
          <span className="text-[14px] text-lp-muted">Cancel any time. The $29 lifetime deal is still on sale next to it.</span>
        </div>
      </div>
    </section>
  );
}
