import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { admin, closePool, createTestUser, deleteTestUsers, resetData, sql, type TestUser } from "./helpers";
import type { SessionContext, Workspace } from "@/lib/auth";
import { dbUser } from "@/lib/db/clients";

/**
 * A workspace that bought a scan pack and has no lifetime access: every signed-in screen it lands on
 * must work on credits and never ask for an API key (conversion pass, 28 Nov 2026).
 */
const session = vi.hoisted(() => ({ userId: "", ctx: null as unknown }));
vi.mock("@/lib/db/session", () => ({
  currentUserDb: async () => dbUser(session.userId),
  currentMember: async () => {
    const { sql } = await import("./helpers");
    const [row] = await sql<{ workspace_id: string }>("select workspace_id from public.workspace_members where user_id = $1 order by created_at limit 1", [session.userId]);
    return row ? { userId: session.userId, workspaceId: row.workspace_id } : null;
  },
}));
vi.mock("@/lib/auth", () => ({ requireSession: async () => session.ctx, getSessionContext: async () => session.ctx }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: () => {}, refresh: () => {} }),
  usePathname: () => "/app",
  useSearchParams: () => new URLSearchParams(),
  notFound: () => { throw new Error("NOT_FOUND"); },
  redirect: () => { throw new Error("REDIRECT"); },
}));

let u: TestUser;
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, " ");
/** What a pack buyer must never be asked for. */
const KEY_PROMPTS = ["My own keys", "Settings → API keys", "Add your DataForSEO login", "API keys connected", "Spent on your keys", "needs your own DataForSEO login", "Add an API key"];

beforeAll(async () => {
  process.env.RANKBYAI_MOCK_PROVIDERS = "1";
  delete process.env.VERCEL;
  await resetData();
  u = await createTestUser("packpages");
  await sql("insert into public.credit_ledger (workspace_id, delta, reason) values ($1, 25, 'pack_purchase')", [u.workspaceId]);
  await admin.from("businesses").insert({ workspace_id: u.workspaceId, name: "Northgate Family Dental", city: "Austin", country: "US", lat: 30.3172, lng: -97.7231, cid: "mock-cid-target", primary_category: "Dentist", source: "search" });
  const [workspace] = await sql<Workspace>("select * from public.workspaces where id = $1", [u.workspaceId]);
  expect(workspace.plan).toBe("locked");
  session.userId = u.id;
  session.ctx = { user: { id: u.id, email: u.email, emailVerified: true, name: null }, workspace, role: "owner", isAdmin: false } satisfies SessionContext;
});
afterAll(async () => {
  delete process.env.RANKBYAI_MOCK_PROVIDERS;
  await resetData();
  await deleteTestUsers();
  await closePool();
});

const noKeyPrompt = (html: string) => {
  for (const p of KEY_PROMPTS) expect(html, p).not.toContain(p);
};

describe("a pack without lifetime access, signed in", () => {
  it("dashboard: the checklist and credits, no key prompts", async () => {
    const { default: DashboardPage } = await import("@/app/app/page");
    const html = text(renderToStaticMarkup(await DashboardPage()));
    expect(html).toContain("Scan credits");
    expect(html).toContain("No API keys needed");
    noKeyPrompt(html);
  });

  it("businesses: the listing search is open on our key", async () => {
    const { default: BusinessesPage } = await import("@/app/app/businesses/page");
    const html = text(renderToStaticMarkup(await BusinessesPage()));
    expect(html).not.toContain("Adding businesses needs");
    noKeyPrompt(html);
  });

  it("AI and Maps scan forms and the audit form run on included scans only, without schedules", async () => {
    const { ScanIndexPage } = await import("@/components/app/scan-pages");
    const { AuditIndexPage } = await import("@/components/app/audit-pages");
    for (const kind of ["ai", "maps"] as const) {
      const html = text(renderToStaticMarkup(await ScanIndexPage({ ctx: session.ctx as SessionContext, kind })));
      expect(html).toContain("Included scans, on our API keys");
      expect(html).not.toContain("Needs lifetime access");
      expect(html).not.toContain("Weekly");
      noKeyPrompt(html);
    }
    const audit = text(renderToStaticMarkup(await AuditIndexPage({ ctx: session.ctx as SessionContext })));
    expect(audit).toContain("Included scans, on our API keys");
    noKeyPrompt(audit);
  });
});
