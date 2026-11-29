"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { CheckShown } from "@/app/free-check/shown";
import type { CheckSummary } from "@/components/report/check-summary";
import { takeIndexCheckSource } from "@/lib/ai-index/check-source";
import { COUNTRY_OPTION_GROUPS, countryLanguageNote, DEFAULT_COUNTRY } from "@/lib/countries";
import { FREE_CHECK_DEFAULT_RADIUS, FREE_CHECK_RADII } from "@/lib/free-check-input";
import { fmtPrice } from "@/lib/ladder";
import { PACKS } from "@/lib/pricing-constants";
import { creamClass, outlineClass } from "./lp";
import { useOffer } from "./offer-context";
import { resetTurnstile, TurnstileWidget } from "./turnstile-widget";

const field =
  "w-full min-w-0 rounded-[11px] border border-lp-border bg-[#0b0b0b] px-4 py-[13px] text-[16px] text-lp-fg placeholder:text-lp-dim hover:border-lp-border-3 sm:text-[15px]";
const FAILED = "Something went wrong. Try again.";
/** Answers after which the server holds a new state, so the result endpoint has news. */
const STATE_CHANGED = new Set(["failed", "retry", "day_cap", "month_cap", "not_found"]);
const MARKER = "rb_fcm=1";

type View =
  | { kind: "form" }
  | { kind: "running"; business: string }
  | { kind: "waiting"; business: string; message: string }
  | { kind: "result"; summary: CheckSummary };

const signupThen = (next: string) => `/signup?next=${encodeURIComponent(next)}`;
const pack = PACKS.pack_25;

/**
 * The free check as the homepage's hero (conversion pass, 28 Nov 2026): business, city, one button,
 * and the result on this same page, without an account. The check is a 3×3 grid out to a service-area
 * radius (default 10 miles), because the business's own pin alone can say "named everywhere" while it is
 * missing a few miles out. The result leads with the gap; the two offers sit right under it.
 */
export function HeroCheck({ turnstileSiteKey, open, packsOpen }: { turnstileSiteKey: string; open: boolean; packsOpen: boolean }) {
  const [view, setView] = useState<View>({ kind: "form" });
  const [error, setError] = useState<string | null>(null);
  const [existing, setExisting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [country, setCountry] = useState(DEFAULT_COUNTRY);
  const [radius, setRadius] = useState<number>(FREE_CHECK_DEFAULT_RADIUS);
  const running = useRef(false);

  /** Reads the check this browser holds and shows whatever state it is in. Returns that state. */
  const refresh = useCallback(async (): Promise<string> => {
    try {
      const res = await fetch("/api/free-check/result", { cache: "no-store" });
      const j = (await res.json()) as { state: string; summary?: CheckSummary; business?: string; message?: string };
      if (j.state === "done" && j.summary) setView({ kind: "result", summary: j.summary });
      else if (j.state === "pending") setView({ kind: "running", business: j.business ?? "the business" });
      else if (j.state === "waiting") setView({ kind: "waiting", business: j.business ?? "the business", message: j.message ?? "" });
      else {
        if (j.state === "failed" && j.message) setError(j.message);
        setView({ kind: "form" });
      }
      return j.state;
    } catch {
      setError(FAILED);
      setView({ kind: "form" });
      return "error";
    }
  }, []);

  /** Runs the check (the server call is idempotent) until it is done, failed, or waiting for the budget. */
  const execute = useCallback(async () => {
    if (running.current) return;
    running.current = true;
    try {
      for (let attempt = 0; attempt < 40; attempt++) {
        let json: { running?: boolean; message?: string; error?: string } = {};
        let ok = false;
        try {
          const res = await fetch("/api/free-check/execute", { method: "POST", cache: "no-store" });
          ok = res.ok;
          json = await res.json().catch(() => ({}));
        } catch {
          setError("We lost the connection. Reload the page to continue: your check is kept.");
          return;
        }
        if (ok || STATE_CHANGED.has(json.error ?? "")) {
          const state = await refresh();
          if (state !== "pending") return;
        } else if (!json.running) {
          setError(json.message ?? "The check could not run right now. Reload the page later: your check is kept.");
          return;
        }
        await new Promise((r) => setTimeout(r, 4000));
      }
      setError("The check is taking longer than expected. Reload the page in a minute.");
    } finally {
      running.current = false;
    }
  }, [refresh]);

  // A browser that already ran a check sees its result (or its running check) here again.
  useEffect(() => {
    if (!document.cookie.split("; ").includes(MARKER)) return;
    // After the first paint, so the static form is what loads first.
    const t = setTimeout(() => {
      void refresh().then((state) => {
        if (state === "pending") void execute();
      });
    }, 0);
    return () => clearTimeout(t);
  }, [refresh, execute]);

  if (view.kind === "result") return <CheckResult summary={view.summary} packsOpen={packsOpen} />;

  if (view.kind === "running" || view.kind === "waiting") {
    return (
      <div id="free-check" className="mt-8 flex w-full max-w-[880px] flex-col items-start gap-4 rounded-[20px] border border-[rgba(255,255,255,0.12)] bg-[rgba(10,8,7,0.82)] p-[clamp(20px,3vw,32px)] text-left backdrop-blur-[16px]" aria-live="polite">
        <h2 className="m-0 text-[clamp(22px,2.6vw,30px)] leading-[1.1] font-semibold tracking-[-0.03em]">
          {view.kind === "running" ? `Checking ${view.business}…` : `Your check of ${view.business} is waiting.`}
        </h2>
        {view.kind === "running" ? (
          <>
            <p className="m-0 text-[15.5px] leading-[1.6] text-lp-muted">
              We are asking ChatGPT, Perplexity and Gemini who they recommend at 9 points across the area, and looking up the Google Maps rank at each one. This takes about a minute. Keep this page open.
            </p>
            <div className="h-[3px] w-full overflow-hidden rounded-full bg-lp-line"><div className="h-full w-1/3 animate-pulse rounded-full bg-lp-fg" /></div>
          </>
        ) : (
          <p role="status" className="m-0 text-[15.5px] leading-[1.6] text-lp-muted">
            {view.message} Nothing was charged and nothing ran: free checks run on our own API keys within a fixed budget.
          </p>
        )}
        {error ? <p role="alert" className="m-0 text-[14px] text-lp-strike">{error}</p> : null}
      </div>
    );
  }

  return (
    <form
      id="free-check"
      className="mt-8 flex w-full max-w-[880px] flex-col gap-3 text-left"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError(null);
        setExisting(false);
        const form = e.currentTarget;
        const fd = new FormData(form);
        const indexSource = takeIndexCheckSource();
        try {
          const res = await fetch("/api/free-check", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              business_name: fd.get("business_name"), city: fd.get("city"), country, radius_miles: radius,
              turnstile_token: fd.get("cf-turnstile-response") ?? undefined, ...(indexSource ? { source_page: indexSource } : {}),
            }),
          });
          const json = (await res.json().catch(() => ({}))) as { message?: string; next?: string; error?: string };
          if (res.ok) {
            setView({ kind: "running", business: String(fd.get("business_name") ?? "the business") });
            setBusy(false);
            void execute();
            return;
          }
          if (json.next) {
            // This browser already has a check: show it.
            setExisting(true);
            const state = await refresh();
            if (state === "pending") void execute();
          }
          setError(json.message ?? FAILED);
        } catch {
          setError(FAILED);
        }
        resetTurnstile(form);
        setBusy(false);
      }}
    >
      <div className="grid grid-cols-1 gap-[10px] sm:grid-cols-[1.4fr_1fr]">
        <label className="block">
          <span className="sr-only">Business name</span>
          <input name="business_name" required minLength={2} maxLength={120} placeholder="Business name, as on Google Maps" autoComplete="organization" className={field} />
        </label>
        <label className="block">
          <span className="sr-only">City</span>
          <input name="city" required minLength={2} maxLength={80} placeholder="City" autoComplete="address-level2" className={field} />
        </label>
      </div>
      <div className="grid grid-cols-1 gap-[10px] sm:grid-cols-[1fr_1fr_auto]">
        <label className="block min-w-0">
          <span className="sr-only">Country</span>
          <select name="country" value={country} onChange={(e) => setCountry(e.target.value)} className={`${field} cursor-pointer`}>
            {COUNTRY_OPTION_GROUPS.map((g) => (
              <optgroup key={g.label} label={g.label}>
                {g.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
              </optgroup>
            ))}
          </select>
        </label>
        <label className="block min-w-0">
          <span className="sr-only">Area to check</span>
          <select name="radius_miles" value={radius} onChange={(e) => setRadius(Number(e.target.value))} className={`${field} cursor-pointer`}>
            {FREE_CHECK_RADII.map((r) => <option key={r} value={r}>{r} miles around it{r === FREE_CHECK_DEFAULT_RADIUS ? " (service area)" : ""}</option>)}
          </select>
        </label>
        {open ? (
          <button type="submit" disabled={busy} className={creamClass("block", "cursor-pointer justify-center rounded-[11px] border-0 px-6 py-[13px] text-[16px] whitespace-nowrap")}>
            <span>{busy ? "One moment…" : "Run the free check"}</span>
            <span aria-hidden>→</span>
          </button>
        ) : (
          <button type="submit" disabled className="cursor-not-allowed rounded-[11px] border border-lp-border bg-[#141414] px-6 py-[13px] text-[15px] text-lp-dim">Not open right now</button>
        )}
      </div>
      {countryLanguageNote(country) ? <p className="m-0 text-[12.5px] leading-[1.55] text-lp-dim">{countryLanguageNote(country)}</p> : null}
      {turnstileSiteKey ? <TurnstileWidget siteKey={turnstileSiteKey} /> : null}
      {error ? (
        <p role="alert" className="m-0 text-[14px] leading-[1.5] text-lp-strike">
          {error} {existing ? <Link href="/free-check" className="text-lp-fg underline underline-offset-2">See your result</Link> : null}
        </p>
      ) : null}
      <p className="m-0 text-[13.5px] leading-[1.55] text-[#d9cfc4]">
        Free, no sign-up, no card. 9 points across the area, on three AI assistants and Google Maps, in about a minute. One free check per person.
      </p>
    </form>
  );
}

/** Points where the business was named, as a share of the answers there: the cell's tone. */
function cellTone(named: number, answered: number): string {
  if (answered === 0) return "bg-[#141414] text-lp-dim";
  if (named === 0) return "bg-[#3a1717] text-[#f3c7c0]";
  if (named < answered) return "bg-[#3b3014] text-[#f1dfa8]";
  return "bg-[#143a22] text-[#bfe8cb]";
}

function CheckResult({ summary: s, packsOpen }: { summary: CheckSummary; packsOpen: boolean }) {
  const { offer } = useOffer();
  const lifetime = offer?.open ? offer : null;
  const area = s.radiusMiles ? `${s.n}×${s.n} points, ${s.radiusMiles} miles around ${s.business.place || "the business"}` : `${s.business.place || "the business"}`;
  return (
    <section id="free-check" aria-labelledby="check-h" className="mt-8 flex w-full max-w-[980px] flex-col gap-6 rounded-[20px] border border-[rgba(255,255,255,0.12)] bg-[rgba(10,8,7,0.88)] p-[clamp(20px,3vw,36px)] text-left backdrop-blur-[16px]">
      <CheckShown />
      <div className="flex flex-col gap-3">
        <span className="font-mono text-[12px] tracking-[0.12em] text-lp-accent-text uppercase">Free check · {s.business.name} · {area}</span>
        <h2 id="check-h" className="m-0 text-[clamp(19px,2.1vw,24px)] leading-[1.35] font-semibold tracking-[-0.015em] text-pretty">{s.headline}</h2>
      </div>

      <div className="grid grid-cols-1 gap-6 md:grid-cols-[1fr_auto]">
        <div className="flex min-w-0 flex-col gap-5">
          {s.engines.length ? (
            <div className="flex flex-col gap-2">
              <span className="text-[13px] tracking-[0.08em] text-lp-dim uppercase">Where each assistant leaves it out</span>
              <ul className="m-0 flex list-none flex-col gap-1 p-0">
                {s.engines.map((e) => (
                  <li key={e.label} className="flex flex-wrap items-baseline justify-between gap-2 border-b border-lp-line py-[6px] text-[15px]">
                    <span>{e.label}</span>
                    <span className="font-mono text-[14px] text-lp-muted">
                      {e.answered - e.named > 0 ? <span className="text-[#f3c7c0]">not named at {e.answered - e.named} of {e.answered}</span> : <span className="text-[#bfe8cb]">named at all {e.answered}</span>}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {s.instead.length ? (
            <div className="flex flex-col gap-2">
              <span className="text-[13px] tracking-[0.08em] text-lp-dim uppercase">Named instead</span>
              <ul className="m-0 flex list-none flex-col gap-1 p-0">
                {s.instead.map((r) => (
                  <li key={r.name} className="flex flex-wrap items-baseline justify-between gap-2 text-[15px]">
                    <span className="min-w-0 truncate">{r.name}</span>
                    <span className="font-mono text-[14px] text-lp-muted">at {r.points} of {s.points} points</span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {s.maps && s.maps.done > 0 ? (
            <p className="m-0 text-[15px] leading-[1.55] text-lp-muted">
              Google Maps{s.maps.keyword ? ` (“${s.maps.keyword}”)` : ""}: in the top 3 at <span className="text-lp-fg">{s.maps.top3} of {s.maps.done}</span> points
              {s.maps.pinRank != null ? `, #${s.maps.pinRank} at the business itself` : ", and not in the top 20 at the business itself"}.
            </p>
          ) : null}
        </div>

        {s.cells.length > 1 ? (
          <figure className="m-0 flex flex-col items-center gap-2">
            <div className="grid gap-[6px]" style={{ gridTemplateColumns: `repeat(${s.n}, 74px)` }} role="img" aria-label={`Grid of ${s.cells.length} points: how many assistants named the business at each point, and its Maps rank there`}>
              {s.cells.map((c) => (
                <div key={`${c.row}-${c.col}`} className={`flex h-[60px] flex-col items-center justify-center rounded-[10px] font-mono text-[12px] leading-tight whitespace-nowrap ${cellTone(c.named, c.answered)}`}>
                  {c.answered ? <span className="text-[15px] font-semibold">{c.named}/{c.answered}</span> : null}
                  <span className={c.answered ? "opacity-80" : "text-[13px]"}>{c.mapsDone ? (c.mapsRank ? `Maps #${c.mapsRank}` : "Maps 20+") : c.answered ? "" : "no results"}</span>
                </div>
              ))}
            </div>
            <figcaption className="max-w-[220px] text-center text-[12px] leading-[1.45] text-lp-dim">
              {s.engines.length ? "North at the top. Assistants that named it at each point, and its Maps rank there; the middle is the business." : "North at the top. Its Google Maps rank at each point; the middle is the business."}
            </figcaption>
          </figure>
        ) : null}
      </div>

      <div className="flex flex-col gap-3 border-t border-lp-line pt-5">
        <div className="flex flex-wrap gap-3">
          {packsOpen ? (
            <a href={signupThen("/app/get/pack_25")} className={creamClass("md")}>
              <span>Full grid for this business, ${pack.priceCents / 100}, no API keys</span><span aria-hidden>→</span>
            </a>
          ) : null}
          {lifetime ? (
            <a href={signupThen("/app/get/lifetime")} className={packsOpen ? outlineClass("px-4 py-[11px]") : creamClass("md")}>
              <span>Lifetime, {fmtPrice(lifetime.currentPriceUsd)}, bring your own keys</span>
            </a>
          ) : null}
        </div>
        <p className="m-0 text-[13px] leading-[1.55] text-lp-dim">
          {packsOpen ? `The full grid checks 25 points on each assistant and 49 on Google Maps, on our API keys. It uses 4 of the ${pack.credits} credits; the rest run your next grids and audits. ` : ""}
          AI answers vary between runs, places and time; this is one observation.{" "}
          <Link href="/free-check" className="text-lp-muted underline underline-offset-2">See every answer and the map</Link>
        </p>
      </div>
    </section>
  );
}
