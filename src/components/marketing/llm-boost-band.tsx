import Link from "next/link";
import { LLM_BOOST_PAGE, LLM_BOOST_PATH } from "@/lib/llm-boost";
import { outlineClass } from "./lp";

/**
 * "Want it done for you?": a small, secondary pointer to /llm-boost on the home and pricing pages. It uses
 * the outline button, never the cream one, so the free check stays the one primary action on the home page.
 */
export function LlmBoostBand() {
  return (
    <section aria-labelledby="llm-boost" className="container-lp py-10">
      <div className="flex flex-col gap-4 rounded-[18px] border border-lp-line p-[clamp(20px,4vw,32px)] md:flex-row md:items-center md:justify-between md:gap-8">
        <div className="flex max-w-[720px] flex-col gap-2">
          <h2 id="llm-boost" className="m-0 text-[22px] leading-tight font-semibold tracking-[-0.02em]">Want it done for you?</h2>
          <p className="m-0 text-[15.5px] leading-normal text-lp-muted">
            The LLM Boost: we fix what keeps AI assistants from finding a local business (profile, listings, indexing, on-page) and show a dated before/after grid. {LLM_BOOST_PAGE.price}, no guaranteed position.
          </p>
        </div>
        <Link href={LLM_BOOST_PATH} className={outlineClass("shrink-0 self-start md:self-auto")}>
          <span>See the LLM Boost</span><span aria-hidden>→</span>
        </Link>
      </div>
    </section>
  );
}
