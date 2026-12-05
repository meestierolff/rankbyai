import { afterEach, describe, expect, it } from "vitest";
import { SUPPORT_EMAIL } from "@/lib/copy";
import { miscEnv } from "@/lib/env";
import { LLM_BOOST_PAGE as P, LLM_BOOST_PATH, LLM_BOOST_UPDATED, llmBoostIntakeMailto, llmBoostRequestMailto } from "@/lib/llm-boost";
import { LLM_BOOST } from "@/lib/pricing-constants";
import { STATIC_PAGES } from "@/lib/site-pages";

const allText = () =>
  [P.title, P.description, P.h1, P.sub, P.price, P.scope, P.disclaimer, P.measured, P.notIncluded, P.timeline, P.addOnsNote,
    ...P.choices.flatMap((c) => [c.who, c.what]), ...P.included.flatMap((i) => [i.title, i.detail]), ...P.addOns, ...P.intake,
    ...P.faqs.flatMap((f) => [f.q, f.a])].join("\n");

describe("/llm-boost", () => {
  it("is in the sitemap and llms.txt list with its H1 and real edit date", () => {
    expect(STATIC_PAGES.filter((p) => p.path === LLM_BOOST_PATH)).toEqual([{ path: LLM_BOOST_PATH, title: P.h1, updated: LLM_BOOST_UPDATED, inLlms: true }]);
  });

  it("takes its price and scope from the constants", () => {
    expect(P.price).toBe(`$${LLM_BOOST.priceUsd} one-time`);
    expect(P.scope).toContain(`up to ${LLM_BOOST.searchTerms} search terms`);
    expect(P.addOns[0]).toBe(`Extra location: +$${LLM_BOOST.addOns.extraLocationUsd}`);
  });

  it("shows the no-guarantee line from the offer, word for word", () => {
    expect(P.disclaimer).toBe(
      "No one controls what an AI writes, so we don't guarantee a position or a mention. We guarantee the work listed here and a dated before/after measurement across your service area, per AI engine.",
    );
  });

  it("says the grid measures three engines and that Claude is not one of them", () => {
    expect(P.measured).toContain("ChatGPT, Perplexity and Gemini");
    expect(P.measured).toContain("Claude is not in the grid yet");
  });

  it("keeps the house rules: no blast, award, #1, best-in-class claims, invented proof or em dashes", () => {
    const text = allText();
    expect(text).not.toMatch(/\b(blast|awards?|guaranteed (rank|result)|the first|the only|unlock|elevate|seamless|game-changer|delve)\b|#1/i);
    expect(text.replace(/best-of/g, "")).not.toMatch(/\bbest\b/i);
    expect(text).not.toMatch(/\d+ ?%/);
    expect(text).not.toContain("—");
  });

  it("puts no paid press release in the standard package", () => {
    expect(P.included.some((i) => /press release/i.test(`${i.title} ${i.detail}`))).toBe(false);
    expect(P.addOns.some((a) => /press release/i.test(a))).toBe(true);
  });

  it("builds the intake and request emails to the support address, one line per field", () => {
    for (const href of [llmBoostIntakeMailto(), llmBoostRequestMailto()]) {
      expect(href.startsWith(`mailto:${SUPPORT_EMAIL}?subject=`)).toBe(true);
      const body = decodeURIComponent(new URL(href).searchParams.get("body") ?? "");
      for (const field of P.intake) expect(body).toContain(`${field}: `);
    }
  });
});

describe("LLM_BOOST_PAYMENT_LINK", () => {
  const before = process.env.LLM_BOOST_PAYMENT_LINK;
  afterEach(() => {
    if (before === undefined) delete process.env.LLM_BOOST_PAYMENT_LINK;
    else process.env.LLM_BOOST_PAYMENT_LINK = before;
  });

  it("uses an https link and treats anything else as not set", () => {
    process.env.LLM_BOOST_PAYMENT_LINK = "  https://buy.stripe.com/test_abc123  ";
    expect(miscEnv.llmBoostPaymentLink()).toBe("https://buy.stripe.com/test_abc123");
    for (const bad of ["", "[STRIPE_PAYMENT_LINK_LLM_BOOST]", "http://buy.stripe.com/x", "javascript:alert(1)", "https://x.test/a b"]) {
      process.env.LLM_BOOST_PAYMENT_LINK = bad;
      expect(miscEnv.llmBoostPaymentLink(), bad).toBe("");
    }
  });
});
