import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { closePool, createTestUser, deleteTestUsers, resetData, sql, type TestUser } from "./helpers";
import type { SessionContext, Workspace } from "@/lib/auth";

/** The agency's Pitch plan page, signed in, without lifetime access or credits (a plan-only workspace). */
const session = vi.hoisted(() => ({ ctx: null as unknown, after: 0 }));
vi.mock("@/lib/auth", () => ({ requireSession: async () => session.ctx, getSessionContext: async () => session.ctx }));
vi.mock("next/server", async (orig) => ({ ...(await orig<object>()), after: () => { session.after += 1; } }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {}, refresh: () => {} }), usePathname: () => "/app/pitch", useSearchParams: () => new URLSearchParams() }));

const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, " ");
let u: TestUser;

beforeAll(async () => {
  process.env.RANKBYAI_MOCK_PROVIDERS = "1";
  await resetData();
  u = await createTestUser("pitchpage");
  const [workspace] = await sql<Workspace>("select * from public.workspaces where id = $1", [u.workspaceId]);
  session.ctx = { user: { id: u.id, email: u.email, emailVerified: true, name: null }, workspace, role: "owner", isAdmin: false } satisfies SessionContext;
});
afterAll(async () => {
  delete process.env.RANKBYAI_MOCK_PROVIDERS;
  await resetData();
  await deleteTestUsers();
  await closePool();
});

describe("Pitch plan page", () => {
  it("without a plan: explains it and how to join", async () => {
    const { default: Page } = await import("@/app/app/pitch/page");
    const html = text(renderToStaticMarkup(await Page()));
    expect(html).toContain("How it works");
    expect(html).toContain("Pitch 10: 10 reports a month for $49");
    expect(html).toContain("to join");
  });

  it("with a plan: the month, the setup and a delivered report", async () => {
    const deliver = await import("@/lib/pitch/deliver");
    await deliver.enablePitchPlan({ workspaceId: u.workspaceId, tier: "pitch_10", source: "admin" });
    const v = deliver.validateSetup({ niches: "dentist", city: "Austin, TX", country: "US", radius_miles: 10, brand_name: "Lone Star Growth" });
    if (!v.ok) throw new Error(v.message);
    await deliver.saveSetup(u.workspaceId, v.value);
    const plan = (await deliver.getPitchPlan(u.workspaceId))!;
    await sql("insert into public.pitch_slots (workspace_id, period_start, kind, status, niche, report_slug, delivered_at, business, gap) values ($1, $2, 'auto', 'delivered', 'dentist', 'abcdefghijkl', now(), $3, $4)", [
      u.workspaceId, plan.period_start, JSON.stringify({ name: "Northgate Family Dental" }), JSON.stringify({ verdict: { summary: "Out of the Google Maps top 3 at 5 of 8 points 10 miles out." } }),
    ]);
    const { default: Page } = await import("@/app/app/pitch/page");
    const before = session.after;
    const html = text(renderToStaticMarkup(await Page()));
    expect(html).toContain("Pitch 10: 10 white-label prospect reports a month");
    expect(html).toContain("Ready this month");
    expect(html).toContain("Northgate Family Dental");
    expect(html).toContain("Out of the Google Maps top 3 at 5 of 8 points 10 miles out.");
    expect(html).toContain("Open the report");
    expect(html).toContain("Name a business yourself");
    expect(html).not.toContain("$0.75"); // the cost cap is ours, not the agency's
    expect(session.after).toBe(before + 1); // the view keeps the month moving
  });

  it("after the plan ends, the delivered reports are still listed", async () => {
    const deliver = await import("@/lib/pitch/deliver");
    await deliver.endPitchPlan(u.workspaceId);
    const { default: Page } = await import("@/app/app/pitch/page");
    const html = text(renderToStaticMarkup(await Page()));
    expect(html).toContain("How it works");
    expect(html).toContain("Your reports (1)");
    expect(html).toContain("Northgate Family Dental");
  });
});
