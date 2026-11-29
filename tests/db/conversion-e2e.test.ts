import Stripe from "stripe";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { closePool, createTestUser, deleteTestUsers, resetData, sql, type TestUser } from "./helpers";

/**
 * The whole conversion path through the app's own route handlers, against the local database with
 * simulated vendors (conversion pass, 28 Nov 2026):
 *
 *   homepage free check (no account) → result → "Full grid for this business, $19, no API keys"
 *   → signed-in checkout for the pack (a workspace WITHOUT lifetime access) → Stripe's webhook
 *   → 25 credits → the full grid for the checked business, on our keys → every funnel event once.
 *
 * Only two things are stand-ins: the signed-in session (Google sign-in cannot run in a test) and the
 * Stripe API call that creates the Checkout page. The webhook is signed with a real Stripe signature
 * and verified by the real handler. tests/live/conversion-live.test.ts pays a real test-mode checkout.
 */
const WEBHOOK_SECRET = "whsec_test_conversion_e2e";
process.env.RANKBYAI_MOCK_PROVIDERS = "1";
process.env.STRIPE_SECRET_KEY = "sk_test_conversion_e2e";
process.env.STRIPE_PRODUCT_LIFETIME = "prod_test_lifetime";
process.env.STRIPE_PRICE_PACK_25 = "price_test_pack_25";
process.env.STRIPE_PRICE_PACK_100 = "price_test_pack_100";
process.env.STRIPE_WEBHOOK_SECRET = WEBHOOK_SECRET;
delete process.env.SCAN_PACKS_FOR_SALE;
delete process.env.TURNSTILE_SECRET_KEY;
delete process.env.VERCEL;
delete process.env.VERCEL_ENV;

const session: { current: unknown } = { current: null };
vi.mock("@/lib/auth", () => ({ getSessionContext: async () => session.current, requireSession: async () => session.current }));
const deferred: { queue: (() => Promise<unknown>)[] } = { queue: [] };
vi.mock("next/server", () => ({ after: (work: () => Promise<unknown>) => { deferred.queue.push(work); } }));
const drain = async () => { while (deferred.queue.length) await deferred.queue.shift()!(); };
vi.mock("@/lib/email", () => ({ sendEmail: async () => true }));
const created: Record<string, unknown>[] = [];
vi.mock("@/lib/stripe", () => ({
  getStripe: () => ({
    checkout: {
      sessions: {
        create: async (params: Record<string, unknown>) => {
          created.push(params);
          const id = `cs_test_e2e_${created.length}`;
          return { id, url: `https://checkout.stripe.test/${id}`, status: "open" };
        },
        retrieve: async () => ({ status: "expired" }),
      },
    },
  }),
}));

const startRoute = await import("@/app/api/free-check/route");
const executeRoute = await import("@/app/api/free-check/execute/route");
const resultRoute = await import("@/app/api/free-check/result/route");
const checkoutRoute = await import("@/app/api/checkout/route");
const webhookRoute = await import("@/app/api/webhooks/stripe/route");
const firstGridRoute = await import("@/app/api/first-grid/route");

let u: TestUser;
const jar = new Map<string, string>();
const cookieHeader = () => [...jar].map(([k, v]) => `${k}=${v}`).join("; ");
const keep = (res: Response) => {
  for (const line of res.headers.getSetCookie()) {
    const [pair] = line.split(";");
    const eq = pair.indexOf("=");
    jar.set(pair.slice(0, eq), pair.slice(eq + 1));
  }
  return res;
};
const req = (path: string, init: { method?: string; body?: unknown } = {}) =>
  new Request(`http://localhost:3100${path}`, {
    method: init.method ?? "POST",
    headers: { "content-type": "application/json", cookie: cookieHeader(), "user-agent": "Mozilla/5.0 e2e", "accept-language": "en-US", "x-forwarded-for": "203.0.113.50" },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });

beforeAll(async () => {
  await resetData();
  u = await createTestUser("e2e-buyer");
  // A brand-new account: no lifetime access, no credits, no API keys.
  session.current = { user: { id: u.id, email: u.email, emailVerified: true, name: null }, workspace: { id: u.workspaceId, plan: "locked", name: "E2E", stripe_customer_id: null, lifetime_seat: null }, role: "owner", isAdmin: false };
});
afterAll(async () => {
  await resetData();
  await deleteTestUsers();
  await closePool();
});

describe("free check → $19 pack → full grid, without an API key", () => {
  it("runs the whole path and records every funnel event exactly once", async () => {
    // 1. The homepage form: name, city, one button (10-mile service area by default).
    jar.set("rb_attr", encodeURIComponent(JSON.stringify({ utm_source: "x-post", utm_medium: "social" })));
    const start = keep(await startRoute.POST(req("/api/free-check", { body: { business_name: "Northgate Family Dental", city: "Austin, TX", country: "US" } })));
    expect(start.status).toBe(200);
    expect(jar.get("rb_fcm")).toBe("1");

    // 2. The page runs the check (twice, as a reload would) and reads the result.
    expect((await executeRoute.POST(req("/api/free-check/execute"))).status).toBe(200);
    expect((await executeRoute.POST(req("/api/free-check/execute"))).status).toBe(200);
    const result = (await (await resultRoute.GET(req("/api/free-check/result", { method: "GET" }))).json()) as { state: string; summary: { n: number; radiusMiles: number; headline: string; cells: unknown[] } };
    expect(result.state).toBe("done");
    expect(result.summary).toMatchObject({ n: 3, radiusMiles: 10 });
    expect(result.summary.cells).toHaveLength(9);
    expect(result.summary.headline.length).toBeGreaterThan(20);

    // 3. "Full grid for this business, $19": checkout for a workspace without lifetime access.
    const checkout = keep(await checkoutRoute.POST(req("/api/checkout", { body: { product_key: "pack_25", from_check: true } })));
    expect(checkout.status).toBe(200);
    const body = (await checkout.json()) as { url: string; session_id: string; price_cents: number };
    expect(body).toMatchObject({ price_cents: 1900 });
    expect(created[0]).toMatchObject({ mode: "payment", line_items: [{ price: "price_test_pack_25", quantity: 1 }], metadata: { app: "rankbyai", product_key: "pack_25", workspace_id: u.workspaceId } });
    expect(jar.get("rb_fg")).toMatch(/^[0-9a-f-]{36}\.10$/); // the checked business, copied into this workspace

    // 4. Stripe's webhook (signed, delivered twice): the pack is fulfilled once.
    const event = {
      id: "evt_e2e_1", object: "event", type: "checkout.session.completed", livemode: false, api_version: "2026-09-30.endive", created: Math.floor(Date.now() / 1000),
      data: { object: {
        id: body.session_id, object: "checkout.session", payment_status: "paid", status: "complete", amount_subtotal: 1900, total_details: { amount_tax: 0 }, currency: "usd",
        payment_intent: "pi_test_e2e", customer: "cus_test_e2e", customer_details: { email: u.email }, metadata: (created[0] as { metadata: Record<string, string> }).metadata,
      } },
    };
    for (const id of ["evt_e2e_1", "evt_e2e_2"]) {
      const payload = JSON.stringify({ ...event, id });
      const signature = Stripe.webhooks.generateTestHeaderString({ payload, secret: WEBHOOK_SECRET });
      const res = await webhookRoute.POST(new Request("http://localhost:3100/api/webhooks/stripe", { method: "POST", headers: { "stripe-signature": signature }, body: payload }));
      expect(res.status).toBe(200);
    }
    const [credits] = await sql<{ n: number }>("select coalesce(sum(delta), 0)::int as n from public.credit_ledger where workspace_id = $1", [u.workspaceId]);
    expect(credits.n).toBe(25);
    const [ws] = await sql<{ plan: string }>("select plan from public.workspaces where id = $1", [u.workspaceId]);
    expect(ws.plan).toBe("locked"); // still no lifetime access: the pack alone pays for the grid

    // 5. The thanks page starts the full grid for the checked business (reloaded: still one grid).
    const grid = (await (await firstGridRoute.POST(req("/api/first-grid"))).json()) as { business_id: string; scan_ids: string[] };
    expect(grid.scan_ids).toHaveLength(2);
    jar.set("rb_fg", `${grid.business_id}.10`);
    expect(await (await firstGridRoute.POST(req("/api/first-grid"))).json()).toMatchObject({ existing: true });
    await drain();
    const scans = await sql<{ kind: string; grid_size: number; funding: string; status: string; credits_used: number; radius_miles: string }>(
      "select kind, grid_size, funding, status, credits_used, radius_miles from public.scans where workspace_id = $1 order by kind", [u.workspaceId],
    );
    expect(scans).toEqual([
      { kind: "ai", grid_size: 5, funding: "credits", status: "done", credits_used: 3, radius_miles: "10.00" },
      { kind: "maps", grid_size: 7, funding: "credits", status: "done", credits_used: 1, radius_miles: "10.00" },
    ]);
    const [left] = await sql<{ n: number }>("select coalesce(sum(delta), 0)::int as n from public.credit_ledger where workspace_id = $1", [u.workspaceId]);
    expect(left.n).toBe(21);
    // No API key was ever stored or needed.
    expect(await sql("select 1 from public.api_credentials where workspace_id = $1", [u.workspaceId])).toEqual([]);

    // 6. The funnel: each action once, with the campaign the visitor arrived with.
    const events = await sql<{ name: string; plan: string | null; amount_cents: number | null; utm_source: string | null }>("select name, plan, amount_cents, utm_source from public.funnel_events order by created_at");
    expect(events.map((e) => e.name)).toEqual(["free_check_started", "free_check_completed", "checkout_started", "purchase_completed", "first_scan_completed"]);
    expect(events.find((e) => e.name === "checkout_started")).toMatchObject({ plan: "pack_25", amount_cents: 1900, utm_source: "x-post" });
    expect(events.find((e) => e.name === "purchase_completed")).toMatchObject({ plan: "pack_25", amount_cents: 1900 });
    expect(events.find((e) => e.name === "free_check_started")).toMatchObject({ utm_source: "x-post" });
  }, 120_000);
});
