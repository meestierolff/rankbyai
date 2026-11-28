import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { admin, closePool, createTestUser, deleteTestUsers, resetData, sql, type TestUser } from "./helpers";

/** Concierge links (operator only): one report, branded for a prospect agency, under a new link. */
const session: { current: unknown } = { current: null };
vi.mock("@/lib/auth", () => ({ getSessionContext: async () => session.current }));
const route = await import("@/app/api/admin/concierge/route");
const { getReportView } = await import("@/lib/reports");

let op: TestUser;
let other: TestUser;
const ctx = (u: TestUser, isAdmin: boolean) => ({ user: { id: u.id, email: u.email, emailVerified: true, name: null }, workspace: { id: u.workspaceId, plan: "lifetime", stripe_customer_id: null }, role: "owner", isAdmin });
const post = (body: unknown) => route.POST(new Request("http://localhost/api/admin/concierge", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }));

async function reportFor(u: TestUser, slug: string) {
  const { data: b } = await admin.from("businesses").insert({ workspace_id: u.workspaceId, name: "Lakeside Dental Studio", city: "Austin", country: "US", lat: 30.3, lng: -97.7 }).select("id").single();
  await admin.from("reports").insert({ workspace_id: u.workspaceId, business_id: b!.id, kind: "prospect", share_slug: slug, status: "ready", opener: "At 6 of 9 spots around Austin, AI assistants named Rival and not Lakeside Dental Studio." });
}

beforeAll(async () => {
  await resetData();
  op = await createTestUser("concierge-op");
  other = await createTestUser("concierge-other");
});
beforeEach(async () => {
  await resetData();
  await sql("update public.workspaces set plan = 'lifetime', lifetime_seat = 1, brand_name = null where id = any($1)", [[op.workspaceId, other.workspaceId]]);
});
afterAll(async () => {
  await resetData();
  await deleteTestUsers();
  await closePool();
});

describe("concierge branded links", () => {
  it("copies the operator's report under a new link with the agency's brand; the original stays as it was", async () => {
    await reportFor(op, "opreport000001");
    session.current = ctx(op, true);
    const res = await post({ report: "https://rankbyai.live/r/opreport000001", name: "Acme Local SEO", color: "#1f6feb", website: "https://acme.example", logo_url: "https://acme.example/logo.png" });
    expect(res.status).toBe(200);
    const { url } = (await res.json()) as { url: string };
    const slug = url.split("/r/")[1];
    const branded = await getReportView(slug);
    expect(branded?.brand).toEqual({ name: "Acme Local SEO", logoUrl: "https://acme.example/logo.png", color: "#1f6feb", website: "https://acme.example/", hideRankbyai: true });
    expect(branded?.opener).toContain("Lakeside Dental Studio");
    const original = await getReportView("opreport000001");
    expect(original?.brand.name).toBeNull();
    expect(original?.brand.hideRankbyai).toBe(false);
    expect((await sql("select name from public.funnel_events")).map((r) => r.name)).toEqual(["report_shared"]);
  });

  it("is for the operator only, and only for the operator's own reports", async () => {
    await reportFor(op, "opreport000002");
    await reportFor(other, "otherreport002");
    session.current = ctx(op, false);
    expect((await post({ report: "opreport000002", name: "Acme" })).status).toBe(403);
    session.current = ctx(op, true);
    expect((await post({ report: "otherreport002", name: "Acme" })).status).toBe(404);
    expect((await post({ report: "opreport000002", name: "Acme", logo_url: "http://insecure.example/logo.png" })).status).toBe(400);
  });
});
