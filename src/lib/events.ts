import "server-only";
import { track as vercelTrack } from "@vercel/analytics/server";
import { captureServer } from "@/lib/analytics-server";
import { attributionFromCookieHeader, type Attribution } from "@/lib/attribution";
import { dbAdmin } from "@/lib/db/clients";

/**
 * The funnel, measured on the server (conversion pass, 28 Nov 2026). Each action writes one row to
 * funnel_events; `key` names the action itself (the check, the order, the workspace's first scan), and
 * the table's unique key makes a second write for the same action a no-op. Only the request whose row
 * went in forwards the event to Vercel Web Analytics and PostHog, so every event is counted once
 * however often a browser reloads, retries or opens a second tab.
 *
 * Vercel custom events need a Pro plan (2 properties per event, no UTM there); on Hobby they are
 * dropped by Vercel. The row here is the record: it carries utm_* and is what /admin and the
 * funnel_daily view count.
 */
export type FunnelEvent =
  | "free_check_started" | "free_check_completed" | "signup_completed" | "keys_connected"
  | "first_scan_completed" | "report_shared" | "checkout_started" | "purchase_completed";

export interface EventInput {
  /** The action's own id, e.g. the free check id or the order id. Combined with the name into the dedupe key. */
  key: string;
  workspaceId?: string | null;
  /** Product or plan: lifetime, pack_25, pack_100, … */
  plan?: string | null;
  amountCents?: number | null;
  attribution?: Attribution | null;
  props?: Record<string, string | number | boolean | null>;
  /** The visitor's request headers, for Vercel's server-side event (only user agent, IP and referer are passed on). */
  headers?: Headers | null;
}

export const dedupeKey = (name: FunnelEvent, key: string) => `${name}:${key}`.slice(0, 200);

const clip = (v: string | undefined | null) => (v ? v.slice(0, 200) : null);

/** The first-touch campaign from the request's attribution cookie (stored only within the visitor's consent). */
export const attributionFromHeaders = (headers: Headers | null | undefined): Attribution | null => attributionFromCookieHeader(headers?.get("cookie"));

/** The campaign the workspace owner arrived with, as stored on the profile at signup. */
export async function attributionForWorkspace(workspaceId: string): Promise<Attribution | null> {
  const { data: ws } = await dbAdmin().from("workspaces").select("owner_id").eq("id", workspaceId).maybeSingle();
  if (!ws?.owner_id) return null;
  const { data: p } = await dbAdmin().from("profiles").select("attribution").eq("id", ws.owner_id).maybeSingle();
  return (p?.attribution as Attribution | null) ?? null;
}

/** At most two properties (the Vercel Pro limit): plan first, then the amount or the campaign source. */
export function vercelProps(input: Pick<EventInput, "plan" | "amountCents" | "attribution">): Record<string, string | number> {
  const out: Record<string, string | number> = {};
  if (input.plan) out.plan = input.plan;
  if (input.amountCents != null) out.amount_usd = Math.round(input.amountCents) / 100;
  else if (input.attribution?.utm_source) out.utm_source = input.attribution.utm_source;
  return Object.fromEntries(Object.entries(out).slice(0, 2));
}

async function forwardToVercel(name: FunnelEvent, input: EventInput) {
  // Off Vercel there is no endpoint to send to (local runs, tests).
  if (process.env.VERCEL !== "1") return;
  const h = input.headers;
  const headers: Record<string, string> = { "user-agent": h?.get("user-agent") ?? "rankbyai-server" };
  const ip = h?.get("x-forwarded-for");
  if (ip) headers["x-forwarded-for"] = ip;
  const referer = h?.get("referer");
  if (referer) headers.referer = referer;
  await Promise.race([vercelTrack(name, vercelProps(input), { headers }), new Promise((r) => setTimeout(r, 1500))]);
}

/**
 * Records one funnel action. Returns true only for the request that recorded it first. Never throws:
 * measuring must not break the action it measures.
 */
export async function recordEvent(name: FunnelEvent, input: EventInput): Promise<boolean> {
  const a = input.attribution ?? null;
  try {
    const { data, error } = await dbAdmin()
      .from("funnel_events")
      .upsert({
        name, dedupe_key: dedupeKey(name, input.key), workspace_id: input.workspaceId ?? null, plan: input.plan ?? null,
        amount_cents: input.amountCents ?? null, utm_source: clip(a?.utm_source), utm_medium: clip(a?.utm_medium), utm_campaign: clip(a?.utm_campaign),
        props: input.props ?? {},
      }, { onConflict: "dedupe_key", ignoreDuplicates: true })
      .select("id");
    if (error || !data?.length) return false;
  } catch {
    return false;
  }
  await Promise.allSettled([
    forwardToVercel(name, input),
    captureServer(name, input.workspaceId ?? "anonymous", {
      ...(input.props ?? {}), plan: input.plan ?? null, amount_cents: input.amountCents ?? null, utm_source: a?.utm_source ?? null,
    }),
  ]);
  return true;
}

/**
 * first_scan_completed: a workspace's first scan that returned results, once per workspace. Called
 * whenever a scan finishes; a cheap lookup skips the work when the workspace already has the event.
 */
export async function recordFirstScan(workspaceId: string, props: Record<string, string | number | boolean | null>): Promise<void> {
  try {
    const { data } = await dbAdmin().from("funnel_events").select("id").eq("dedupe_key", dedupeKey("first_scan_completed", workspaceId)).limit(1);
    if (data?.length) return;
    await recordEvent("first_scan_completed", { key: workspaceId, workspaceId, attribution: await attributionForWorkspace(workspaceId), props });
  } catch {
    // measuring must not break a scan
  }
}
