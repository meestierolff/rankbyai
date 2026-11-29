import "server-only";
import { houseBudgetCheck, logHouseSpend } from "@/lib/cost-guard";
import { DEFAULT_COUNTRY, normalizeCountry } from "@/lib/countries";
import { hashIdentifier, randomToken } from "@/lib/crypto";
import { costEnv } from "@/lib/env";
import { resolveCredentials } from "@/lib/keys";
import { isMockMode } from "@/lib/mock";
import { FREE_CHECK_GRID, freeCheckRadius } from "@/lib/free-check-input";
import { ENGINES } from "@/lib/pricing-constants";
import { mapsLive, type MapsItem } from "@/lib/providers/dataforseo";
import { mockBusinessSearch } from "@/lib/providers/mock-data";
import { createScan, processScan } from "@/lib/scans/engine";
import { dbAdmin } from "@/lib/db/clients";

/**
 * Free check (brief 10.4; widened 28 Nov 2026): a 3×3 grid out to a service-area radius, on 3 AI engines
 * and Google Maps at the same 9 points, on house keys.
 *
 * Two ways in, one execution (executeCheck):
 *  - Public, without an account (lib/free-check-public.ts, the homepage form and /free-check): limits
 *    per visitor, fingerprint and IP, plus a daily and monthly budget claimed atomically.
 *  - Signed in (startFreeCheck/runFreeCheck below, /free-check/run): the original flow, kept so links
 *    issued before the public check existed still work. Limits: 1 per verified email, 3 per IP a day.
 */
const DISPOSABLE = new Set([
  "mailinator.com", "guerrillamail.com", "guerrillamail.net", "sharklasers.com", "10minutemail.com", "tempmail.com", "temp-mail.org", "yopmail.com",
  "trashmail.com", "getnada.com", "throwawaymail.com", "maildrop.cc", "dispostable.com", "fakeinbox.com", "mintemail.com", "mytemp.email",
  "tempail.com", "emailondeck.com", "moakt.com", "mohmal.com", "tempmailo.com", "burnermail.io", "mailnesia.com", "spamgourmet.com",
]);

export const isDisposableEmail = (email: string) => DISPOSABLE.has(email.split("@")[1]?.toLowerCase() ?? "");

/**
 * The country chosen in step 1 travels to step 2 (after Google sign-in) in a short-lived cookie tied to
 * the check's id: the free_checks table has no country column. Without the cookie (another browser,
 * cookies cleared) the check runs in the United States, as it did before countries could be chosen.
 */
const COUNTRY_COOKIE = "rbai_fc_country";

export function freeCheckCountryCookie(freeCheckId: string, country: string, secure: boolean): string {
  return `${COUNTRY_COOKIE}=${freeCheckId}.${country}; Path=/api/free-check; Max-Age=${7 * 86_400}; HttpOnly; SameSite=Lax${secure ? "; Secure" : ""}`;
}

export function countryFromFreeCheckCookie(cookieHeader: string | null, freeCheckId: string): string | null {
  for (const part of (cookieHeader ?? "").split(";")) {
    const [name, value] = part.trim().split("=", 2);
    if (name !== COUNTRY_COOKIE || !value) continue;
    const dot = value.lastIndexOf(".");
    if (value.slice(0, dot) === freeCheckId) return normalizeCountry(value.slice(dot + 1));
  }
  return null;
}

export type FreeCheckStart =
  | { ok: true; id: string }
  | { ok: false; status: number; error: string; message: string };

/**
 * Step 1: record the request and enforce the per-network limit. The email is not known yet: it is
 * bound in step 2 from the visitor's verified Google account, which is where the 1-per-email limit applies.
 */
export async function startFreeCheck(input: { ip: string; businessName: string; city: string }): Promise<FreeCheckStart> {
  const admin = dbAdmin();
  const env = costEnv.get();
  const ipHash = hashIdentifier(input.ip);
  const since = new Date(Date.now() - 86_400_000).toISOString();
  const { count } = await admin.from("free_checks").select("id", { count: "exact", head: true }).eq("ip_hash", ipHash).gte("created_at", since);
  if ((count ?? 0) >= env.FREE_CHECKS_PER_IP_PER_DAY) {
    return { ok: false, status: 429, error: "ip_limit", message: "Too many free checks from this network today. Try again tomorrow." };
  }
  const { data, error } = await admin
    .from("free_checks")
    .insert({ email_hash: `pending:${randomToken(18)}`, ip_hash: ipHash, business_name: input.businessName, city: input.city, status: "pending" })
    .select("id")
    .single();
  if (error || !data) return { ok: false, status: 500, error: "server_error", message: "We could not start your free check. Try again." };
  return { ok: true, id: data.id };
}

export type FreeCheckRun =
  | { ok: true; slug: string }
  | { ok: false; status: number; error: string; message: string; queued?: boolean };

/**
 * Runs the check for a signed-in, email-verified user. Idempotent: a finished check returns its report.
 * `country` is the country the visitor chose in step 1 (ISO code); unknown or missing → the United States.
 */
export async function runFreeCheck(input: { freeCheckId: string; userEmail: string; workspaceId: string; country?: string | null }): Promise<FreeCheckRun> {
  const admin = dbAdmin();
  const country = normalizeCountry(input.country) ?? DEFAULT_COUNTRY;
  const env = costEnv.get();
  const emailHash = hashIdentifier(input.userEmail);
  let { data: fc } = await admin.from("free_checks").select("*").eq("id", input.freeCheckId).maybeSingle();
  if (!fc) return { ok: false, status: 404, error: "not_found", message: "This free check link is not valid." };

  if (String(fc.email_hash).startsWith("pending:")) {
    if (isDisposableEmail(input.userEmail)) return { ok: false, status: 400, error: "disposable_email", message: "Please sign in with your work Google account." };
    // Bind the request to this verified email. The unique index makes "one per email" atomic.
    const { data: bound, error: bindError } = await admin.from("free_checks").update({ email_hash: emailHash }).eq("id", fc.id).like("email_hash", "pending:%").select("*").maybeSingle();
    // Two requests for the same link at once (double click, React effect running twice): the other
    // one bound it a moment ago. Read the row again instead of treating it as a second free check.
    const { data: reread } = !bound ? await admin.from("free_checks").select("*").eq("id", fc.id).maybeSingle() : { data: null };
    if (reread && reread.email_hash === emailHash) fc = reread;
    else if (bindError || !bound) {
      const { data: earlier } = await admin.from("free_checks").select("report_id").eq("email_hash", emailHash).maybeSingle();
      if (earlier?.report_id) {
        const { data: rep } = await admin.from("reports").select("share_slug").eq("id", earlier.report_id).eq("revoked", false).maybeSingle();
        if (rep) return { ok: true, slug: rep.share_slug }; // show the check they already have
      }
      return { ok: false, status: 409, error: "already_used", message: `You have used your free check (${env.FREE_CHECKS_PER_EMAIL} per account). Lifetime access unlocks full grids.` };
    } else fc = bound;
  } else if (fc.email_hash !== emailHash) {
    return { ok: false, status: 404, error: "not_found", message: "This free check belongs to a different account." };
  }

  if (fc.report_id) {
    const { data: rep } = await admin.from("reports").select("share_slug").eq("id", fc.report_id).maybeSingle();
    if (rep) return { ok: true, slug: rep.share_slug };
  }
  if (fc.status === "running") return { ok: false, status: 409, error: "running", message: "Your free check is already running. Give it a minute." };

  const budget = await houseBudgetCheck("free", FREE_CHECK_RESERVE_USD);
  if (!budget.ok) {
    await admin.from("free_checks").update({ status: "queued_tomorrow" }).eq("id", fc.id);
    return { ok: false, status: 429, error: "daily_cap", message: budget.message ?? "Today's free checks are used up. Come back tomorrow and open this link again.", queued: true };
  }

  // Claim it (one runner at a time).
  const { data: claimed } = await admin.from("free_checks").update({ status: "running" }).eq("id", fc.id).in("status", ["pending", "queued_tomorrow", "failed"]).select("id").maybeSingle();
  if (!claimed) return { ok: false, status: 409, error: "running", message: "Your free check is already running. Give it a minute." };

  const failWith = async (message: string): Promise<FreeCheckRun> => {
    await admin.from("free_checks").update({ status: "failed" }).eq("id", fc.id);
    return { ok: false, status: 502, error: "check_failed", message };
  };

  try {
    const done = await executeCheck({ workspaceId: input.workspaceId, businessName: fc.business_name, city: fc.city, country });
    if (!done.ok) return failWith(done.message);
    const report = await saveCheckReport({ workspaceId: input.workspaceId, check: done, unlisted: false });
    if (!report) return failWith("The report could not be saved. Try again.");
    await admin.from("free_checks").update({ status: "done", report_id: report.id, finished_at: new Date().toISOString() }).eq("id", fc.id);
    return { ok: true, slug: report.slug };
  } catch {
    return failWith("The check did not complete. Reload this page to try again.");
  }
}

export type CheckExecution =
  | { ok: true; businessId: string; scanIds: string[]; service: string; radiusMiles: number; maps: { keyword: string; rank: number | null; checked: boolean; top: { rank: number; name: string }[] } }
  | { ok: false; code: "unavailable" | "not_on_maps" | "save_failed"; message: string };

/**
 * Upper bound of one check's house cost, reserved against the daily and monthly caps while it runs:
 * the AI grid's cap (FREE_SCAN_CAP_USD, $0.33) + 9 live Maps points ($0.018) + the listing lookup.
 * Measured: $0.16 a check while Gemini is inside its free grounding allowance, about $0.29 beyond it.
 */
export const FREE_CHECK_RESERVE_USD = 0.35;

/** Time one check may spend waiting for answers (the execute route allows 300 s). */
const CHECK_BUDGET_MS = 200_000;

/**
 * The check itself, shared by the signed-in and the public path: find the listing on Google Maps, then
 * a 3×3 grid around it out to `radiusMiles` (default 10): every engine with a house key is asked once at
 * each of the 9 points, and the Google Maps rank is looked up at the same 9 points (live queue).
 * A check of the pin alone can say "named everywhere" while the business is missing a few miles out.
 *
 * Every paid lookup is logged as house spend in `finally`, including calls made before a failure, so
 * a run of junk names still counts against the free-check budget. Scan spend is logged by processScan.
 */
export async function executeCheck(input: { workspaceId: string; businessName: string; city: string; country: string; radiusMiles?: number | null; ref?: string | null }): Promise<CheckExecution> {
  const admin = dbAdmin();
  const spend: Record<string, number> = {};
  const radiusMiles = freeCheckRadius(input.radiusMiles);
  try {
    const creds = await resolveCredentials(null, "free");
    const mock = isMockMode();
    if (!mock && !creds.dataforseo) return { ok: false, code: "unavailable", message: "Free checks are not available right now." };

    // 1. Find the listing.
    const keyword = `${input.businessName} ${input.city}`.trim();
    let listings: MapsItem[];
    if (mock) listings = mockBusinessSearch(input.businessName);
    else {
      const r = await mapsLive(creds.dataforseo!, { keyword, country: input.country, depth: 20 });
      listings = r.items;
      spend.dataforseo = (spend.dataforseo ?? 0) + r.costUsd;
    }
    const listing = listings.find((l) => l.lat != null && l.lng != null);
    if (!listing) return { ok: false, code: "not_on_maps", message: "We could not find that business on Google Maps. Check the name and city, then try again." };

    const { data: business, error: bErr } = await admin.from("businesses").insert({
      workspace_id: input.workspaceId, name: listing.name, cid: listing.cid, place_id: listing.placeId, address: listing.address, city: listing.city ?? input.city,
      region: listing.region, country: listing.country ?? input.country, lat: listing.lat, lng: listing.lng,
      website: listing.url ?? (listing.domain ? `https://${listing.domain}` : null), phone: listing.phone, primary_category: listing.category,
      rating: listing.rating, reviews_count: listing.reviews, source: "search",
    }).select("id").single();
    if (bErr || !business) return { ok: false, code: "save_failed", message: "We could not save the business. Try again." };

    // 2. The same 9 points for the AI grid and the Maps grid (spend capped per scan by houseCapUsd).
    const service = (listing.category ?? "").toLowerCase() || input.businessName;
    const common = { workspaceId: input.workspaceId, plan: "locked" as const, businessId: business.id, keyword: service, radiusMiles, funding: "free" as const, confirm: true };
    const engines = ENGINES.filter((e) => mock || !!creds[e]);
    const [aiScan, mapsScan] = await Promise.all([
      engines.length ? createScan({ ...common, spec: { kind: "ai", grid: FREE_CHECK_GRID, engines: [...engines] } }) : null,
      createScan({ ...common, spec: { kind: "maps", grid: FREE_CHECK_GRID, mode: "live" } }),
    ]);
    const scanIds = [aiScan, mapsScan].flatMap((r) => (r && r.ok ? [r.scanId] : []));
    if (!scanIds.length) return { ok: false, code: "save_failed", message: "The check could not be started. Try again." };
    await Promise.all(scanIds.map((id) => processScan(id, CHECK_BUDGET_MS)));

    // The rank at the business's own point (the middle of the grid), for the result email.
    let pin: { rank: number | null; checked: boolean; top: { rank: number; name: string }[] } = { rank: null, checked: false, top: [] };
    if (mapsScan?.ok) {
      const middle = Math.floor((FREE_CHECK_GRID * FREE_CHECK_GRID) / 2);
      const { data: p } = await admin.from("scan_points").select("status, rank, top").eq("scan_id", mapsScan.scanId).eq("idx", middle).maybeSingle();
      if (p?.status === "done") pin = { rank: p.rank ?? null, checked: true, top: ((p.top ?? []) as { rank: number; name: string }[]).slice(0, 5).map((t) => ({ rank: t.rank, name: t.name })) };
    }
    return { ok: true, businessId: business.id, scanIds, service, radiusMiles, maps: { keyword: service, ...pin } };
  } finally {
    await logHouseSpend("free", null, spend, { workspaceId: input.workspaceId, ref: input.ref ?? null }).catch(() => undefined);
  }
}

/**
 * The report row a check is read from. `unlisted` (the public check) stores it as revoked, so its
 * share link never opens: only the browser holding the check's cookie sees it, on /free-check.
 */
export async function saveCheckReport(input: { workspaceId: string; check: Extract<CheckExecution, { ok: true }>; unlisted: boolean }): Promise<{ id: string; slug: string } | null> {
  const slug = randomToken(12);
  const { check } = input;
  const { data: report, error } = await dbAdmin().from("reports").insert({
    workspace_id: input.workspaceId, business_id: check.businessId, kind: "free_check", scan_ids: check.scanIds, share_slug: slug,
    watermark: true, status: "ready", revoked: input.unlisted, data: { service: check.service, maps: check.maps, radius_miles: check.radiusMiles },
  }).select("id").single();
  return error || !report ? null : { id: report.id, slug };
}
