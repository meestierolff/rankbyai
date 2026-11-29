/**
 * What a workspace may run, by plan and credit balance (conversion pass, 28 Nov 2026). Client-safe and
 * pure, shared by server routes and the app's forms (tests/unit/plan-access.test.ts).
 *
 * Lifetime access runs everything, on the workspace's own API keys or on included scan credits. A
 * workspace without lifetime that bought a scan pack runs what its credits pay for, on our keys: it
 * never needs an API key, which is the point of a pack. Everything that is not a scan stays lifetime:
 * white-label branding, custom domains, API keys, schedules, prospect mode, the citation workflow.
 */
export type Plan = "locked" | "lifetime";
export type RunFunding = "byok" | "credits" | "free" | "internal" | "plan";

/** May this workspace start a run paid this way? Free checks and our own internal runs are not gated by plan. */
export const canRunWith = (plan: Plan, funding: RunFunding): boolean => plan === "lifetime" || funding !== "byok";

/** May this workspace add businesses and run included scans at all? Lifetime, or a credit balance to run them with. */
export const canUseApp = (plan: Plan, credits: number): boolean => plan === "lifetime" || credits > 0;

/** What the app's forms need: `locked` = nothing can run; `keysAllowed` = "My own keys" may be offered. */
export function appAccess(plan: Plan, credits: number): { locked: boolean; keysAllowed: boolean } {
  return { locked: !canUseApp(plan, credits), keysAllowed: plan === "lifetime" };
}

export const KEYS_NEED_LIFETIME = "Running on your own API keys needs lifetime access. Use your included scan credits, or get lifetime access on the Billing page.";
export const APP_NEEDS_CREDITS = "This needs lifetime access or included scan credits. Buy a scan pack or lifetime access on the Billing page.";
