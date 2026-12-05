import type { Metadata } from "next";
import Link from "next/link";
import { ctaClass, Eyebrow } from "@/components/brand/primitives";
import { JsonLd } from "@/components/json-ld";
import { PageShell } from "@/components/marketing/page-shell";
import { AI_DISCLAIMER_SHORT, SUPPORT_EMAIL } from "@/lib/copy";
import { miscEnv } from "@/lib/env";
import { publicEnv } from "@/lib/env-public";
import { LLM_BOOST_PAGE as P, LLM_BOOST_PATH, LLM_BOOST_UPDATED, llmBoostIntakeMailto, llmBoostRequestMailto } from "@/lib/llm-boost";
import { LLM_BOOST } from "@/lib/pricing-constants";
import { breadcrumbLd, faqLd, graph, organizationLd } from "@/lib/seo";

export const metadata: Metadata = {
  title: P.title,
  description: P.description,
  alternates: { canonical: LLM_BOOST_PATH },
  openGraph: { title: P.h1, description: P.description, url: LLM_BOOST_PATH, type: "website" },
  twitter: { card: "summary_large_image", title: P.h1, description: P.description },
};

const h2Class = "m-0 scroll-mt-24 text-[clamp(22px,2.6vw,30px)] leading-[1.15] font-semibold tracking-[-0.02em]";
const linkClass = "text-fg underline underline-offset-[3px] hover:text-fg-2";

/**
 * The LLM Boost: a done-for-you service sold through a Stripe Payment Link (LLM_BOOST_PAYMENT_LINK).
 * No backend: payment on Stripe, the intake by email. While no link is set, the button opens an email.
 */
export default function LlmBoostPage() {
  const site = publicEnv.siteUrl;
  const paymentLink = miscEnv.llmBoostPaymentLink();
  const service = {
    "@type": "Service",
    "@id": `${site}${LLM_BOOST_PATH}#service`,
    name: "LLM Boost",
    serviceType: "Local AI visibility setup with a before/after measurement",
    description: P.sub,
    url: `${site}${LLM_BOOST_PATH}`,
    provider: { "@id": `${site}/#organization` },
    offers: { "@type": "Offer", price: LLM_BOOST.priceUsd.toFixed(2), priceCurrency: "USD", url: `${site}${LLM_BOOST_PATH}` },
  };

  return (
    <PageShell>
      <JsonLd data={graph(organizationLd(), breadcrumbLd([{ name: "Home", path: "/" }, { name: "LLM Boost", path: LLM_BOOST_PATH }]), faqLd([...P.faqs], `${site}${LLM_BOOST_PATH}#faq`), service)} />
      <article className="container-page flex flex-col gap-12 pt-[clamp(48px,7vw,96px)] pb-[var(--rb-section-y)]">
        <header className="flex max-w-[820px] flex-col gap-5">
          <nav aria-label="Breadcrumb" className="text-[13px] text-dim">
            <Link href="/" className="text-dim no-underline hover:text-fg">Home</Link> <span aria-hidden>/</span> <span>LLM Boost</span>
          </nav>
          <Eyebrow>{P.eyebrow}</Eyebrow>
          <h1 className="m-0 text-[clamp(34px,4.8vw,58px)] leading-[1.05] font-semibold tracking-[-0.04em] text-balance">{P.h1}</h1>
          <p className="text-lead m-0">{P.sub}</p>

          <section aria-labelledby="price" className="flex flex-col gap-4 rounded-2xl border border-border bg-surface p-[clamp(20px,3vw,32px)]">
            <h2 id="price" className="m-0 text-[clamp(28px,3.4vw,40px)] leading-none font-semibold tracking-[-0.03em]">{P.price}</h2>
            <p className="m-0 text-[15px] text-muted-foreground">{P.scope}</p>
            <div className="flex flex-wrap items-center gap-4">
              {paymentLink ? (
                <a href={paymentLink} className={ctaClass("md")}><span>Get the LLM Boost</span><span aria-hidden>→</span></a>
              ) : (
                <a href={llmBoostRequestMailto()} className={ctaClass("md")}><span>Request the LLM Boost by email</span><span aria-hidden>→</span></a>
              )}
            </div>
            <ul className="m-0 flex list-none flex-col gap-1 p-0 text-[15px] leading-normal text-fg-2">
              {P.choices.map((c) => <li key={c.who}><strong className="font-semibold">{c.who}:</strong> {c.what}</li>)}
            </ul>
            {paymentLink ? null : <p className="m-0 text-[14px] text-muted-foreground">Online checkout is not open yet. Email {SUPPORT_EMAIL} and you get a payment link back.</p>}
            <p className="m-0 border-t border-line pt-4 text-[14px] leading-normal text-muted-foreground">{P.disclaimer}</p>
          </section>
          <p className="m-0 font-mono text-[12px] text-dim">Updated {new Date(LLM_BOOST_UPDATED).toLocaleDateString("en-US", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" })}</p>
        </header>

        <div className="flex max-w-[820px] flex-col gap-10">
          <section aria-labelledby="included" className="flex flex-col gap-4">
            <h2 id="included" className={h2Class}>What&apos;s included</h2>
            <p className="m-0 text-[17px] leading-relaxed text-fg-2">{P.scope}</p>
            <ol className="m-0 flex list-decimal flex-col gap-4 pl-6 text-[17px] leading-relaxed text-fg-2">
              {P.included.map((item) => (
                <li key={item.title}><strong className="font-semibold text-fg">{item.title}.</strong> {item.detail}</li>
              ))}
            </ol>
            <p className="m-0 text-[15px] leading-normal text-muted-foreground">{P.measured} {AI_DISCLAIMER_SHORT}</p>
            <p className="m-0 text-[15px] leading-normal text-muted-foreground">{P.notIncluded}</p>
          </section>

          <section aria-labelledby="timeline" className="flex flex-col gap-4">
            <h2 id="timeline" className={h2Class}>How long it takes</h2>
            <p className="m-0 text-[17px] leading-relaxed text-fg-2">{P.timeline}</p>
          </section>

          <section aria-labelledby="intake" className="flex flex-col gap-4">
            <h2 id="intake" className={h2Class}>What we need from you</h2>
            <p className="m-0 text-[17px] leading-relaxed text-fg-2">After you pay, send us these details. Nothing starts before we have them.</p>
            <ul className="m-0 flex list-disc flex-col gap-1 pl-6 text-[17px] leading-relaxed text-fg-2">
              {P.intake.map((f) => <li key={f}>{f}</li>)}
            </ul>
            <p className="m-0 text-[15px]"><a href={llmBoostIntakeMailto()} className={linkClass}>Send your details by email</a></p>
          </section>

          <section aria-labelledby="add-ons" className="flex flex-col gap-4">
            <h2 id="add-ons" className={h2Class}>Optional add-ons</h2>
            <ul className="m-0 flex list-disc flex-col gap-1 pl-6 text-[17px] leading-relaxed text-fg-2">
              {P.addOns.map((a) => <li key={a}>{a}</li>)}
            </ul>
            <p className="m-0 text-[15px] leading-normal text-muted-foreground">{P.addOnsNote}</p>
          </section>

          <section aria-labelledby="questions-and-answers" id="faq" className="flex flex-col gap-4">
            <h2 id="questions-and-answers" className={h2Class}>Questions and answers</h2>
            <dl className="m-0 flex flex-col">
              {P.faqs.map((f) => (
                <div key={f.q} className="border-t border-line py-5 first:border-0 first:pt-0">
                  <dt className="text-[18px] font-semibold">{f.q}</dt>
                  <dd className="m-0 mt-2 text-[16px] leading-relaxed text-muted-foreground">{f.a}</dd>
                </div>
              ))}
            </dl>
          </section>
        </div>

        <section className="flex flex-col gap-4 rounded-2xl border border-border bg-surface p-[clamp(20px,3vw,36px)]">
          <h2 className={h2Class}>Rather do it yourself?</h2>
          <p className="m-0 max-w-[720px] text-[16px] leading-relaxed text-muted-foreground">
            The free check shows where ChatGPT, Perplexity and Gemini name a business at 9 points across its area, next to its Google Maps rank. The software runs the same grids, audits and reports for you to use yourself.
          </p>
          <nav aria-label="Related pages" className="flex flex-wrap gap-x-5 gap-y-2 text-[15px]">
            <Link href="/free-check" className={linkClass}>Run a free check</Link>
            <Link href="/pricing" className={linkClass}>Pricing</Link>
            <Link href="/local-seo-audit" className={linkClass}>Local SEO audit</Link>
          </nav>
        </section>
      </article>
    </PageShell>
  );
}
