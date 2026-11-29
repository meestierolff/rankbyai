import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { admin, closePool, createTestUser, deleteTestUsers, resetData, sql, type TestUser } from "./helpers";
import type { Candidate } from "@/lib/prospects/batch";

/**
 * Pitch plan delivery (lib/pitch/deliver). Vendors run in mock mode; the screen for a visible gap is
 * scripted per business, so each test decides which candidates pass and what screening costs.
 */
const screen = vi.hoisted(() => ({
  /** cid → passes the screen? Unlisted: fails. */
  pass: new Set<string>(),
  costUsd: 0.03,
  calls: [] as string[],
}));
vi.mock("@/lib/pitch/screen", async (orig) => {
  const real = await orig<typeof import("@/lib/pitch/screen")>();
  const { gapVerdict } = await import("@/lib/pitch/rules");
  return {
    ...real,
    screenCandidate: async (input: { candidate: Candidate; radiusMiles: number }) => {
      screen.calls.push(input.candidate.cid!);
      const passed = screen.pass.has(input.candidate.cid!);
      const evidence = { mapsOuter: passed ? [5, null, 8, 2, null, 4, 1, 6] : [1, 1, 2, 1, 1, 2, 1, 1], ai: { answered: 3, named: passed ? 0 : 3, engines: ["openai", "perplexity", "gemini"], namedBy: [], instead: passed ? "Rival Dental" : null } };
      return { verdict: gapVerdict(evidence, input.radiusMiles), evidence, scanIds: [], costUsd: screen.costUsd };
    },
  };
});

const deliver = await import("@/lib/pitch/deliver");
const { getReportView } = await import("@/lib/reports");
const { rolloverAfter } = await import("@/lib/pitch/rules");

let u: TestUser;
const SETUP = { niches: ["dentist"], city: "Austin, TX", country: "US", radius_miles: 10, brand_name: "Lone Star Growth", brand_color: "#1F6FEB", brand_website: "https://lonestar.example", logo_url: "https://lonestar.example/logo.png" };
const slots = () => sql<{ id: string; kind: string; status: string; screened: number; spent_usd: string; report_slug: string | null; note: string | null; batch_id: string | null }>(
  "select id, kind, status, screened, spent_usd, report_slug, note, batch_id from public.pitch_slots where workspace_id = $1 order by created_at, id", [u.workspaceId]);

beforeAll(async () => {
  process.env.RANKBYAI_MOCK_PROVIDERS = "1";
  delete process.env.VERCEL;
  await resetData();
});
beforeEach(async () => {
  await resetData();
  u = await createTestUser("pitch");
  screen.pass = new Set();
  screen.costUsd = 0.03;
  screen.calls = [];
});
afterAll(async () => {
  delete process.env.RANKBYAI_MOCK_PROVIDERS;
  await resetData();
  await deleteTestUsers();
  await closePool();
});

async function enable(tier: "pitch_10" | "pitch_30" = "pitch_10") {
  await deliver.enablePitchPlan({ workspaceId: u.workspaceId, tier, source: "admin" });
  const v = deliver.validateSetup(SETUP);
  if (!v.ok) throw new Error(v.message);
  await deliver.saveSetup(u.workspaceId, v.value);
}

describe("pitch plan: setup", () => {
  it("rejects a setup without an agency name, a bad radius or an http logo", () => {
    expect(deliver.validateSetup({ ...SETUP, brand_name: "" }).ok).toBe(false);
    expect(deliver.validateSetup({ ...SETUP, radius_miles: 7 }).ok).toBe(false);
    expect(deliver.validateSetup({ ...SETUP, logo_url: "http://lonestar.example/logo.png" }).ok).toBe(false);
    expect(deliver.validateSetup({ ...SETUP, niches: "a, b, c, d" }).ok).toBe(false);
    expect(deliver.validateSetup({ ...SETUP, niches: "Dentist, orthodontist, dentist" })).toMatchObject({ ok: true, value: { niches: ["dentist", "orthodontist"] } });
  });

  it("does nothing until the setup is complete", async () => {
    await deliver.enablePitchPlan({ workspaceId: u.workspaceId, tier: "pitch_10", source: "admin" });
    const r = await deliver.runPitchPlan(u.workspaceId, 60_000);
    expect(r).toMatchObject({ ran: true, progressed: false });
    expect(await slots()).toEqual([]);
  });
});

describe("pitch plan: delivery", () => {
  it("screens until a business shows a gap, delivers its white-label report, and keeps the brand after the plan ends", async () => {
    screen.pass = new Set(["mock-prospect-1"]); // the first candidate fails, the second passes
    await enable();
    await deliver.runPitchPlan(u.workspaceId, 200_000);

    const s = await slots();
    expect(s).toHaveLength(2); // pitch_10: two a day
    const delivered = s.filter((x) => x.status === "delivered");
    expect(delivered).toHaveLength(1);
    expect(screen.calls).toContain("mock-prospect-0"); // screened and dropped (the two reports screen side by side)
    expect(screen.calls).toContain("mock-prospect-1");
    const slug = delivered[0].report_slug!;
    let view = await getReportView(slug);
    expect(view?.brand).toMatchObject({ name: "Lone Star Growth", color: "#1F6FEB", website: "https://lonestar.example/", logoUrl: "https://lonestar.example/logo.png", hideRankbyai: true });
    // The plan's own funding: no credits used, house spend logged as "plan".
    expect(await sql("select 1 from public.credit_ledger where workspace_id = $1", [u.workspaceId])).toEqual([]);
    const [{ funding }] = await sql<{ funding: string }>("select funding from public.prospect_batches where id = $1", [delivered[0].batch_id]);
    expect(funding).toBe("plan");

    // The plan ends and the workspace has no lifetime access: the link the agency sent keeps its brand.
    await deliver.endPitchPlan(u.workspaceId);
    view = await getReportView(slug);
    expect(view?.brand.name).toBe("Lone Star Growth");
    expect(view?.brand.hideRankbyai).toBe(true);
  });

  it("never screens a business twice for one agency, nor one already in its own list", async () => {
    await admin.from("businesses").insert({ workspace_id: u.workspaceId, name: "Own client", cid: "mock-prospect-0", city: "Austin", country: "US", lat: 30.2, lng: -97.7, source: "search" });
    await enable();
    await deliver.runPitchPlan(u.workspaceId, 120_000);
    expect(screen.calls).not.toContain("mock-prospect-0");
    expect(new Set(screen.calls).size).toBe(screen.calls.length);
  });

  it("holds each report to its cost cap: a report with no gap found stays open (not used)", async () => {
    screen.costUsd = 0.1; // nothing passes, and screening is dear
    await enable();
    await deliver.runPitchPlan(u.workspaceId, 200_000);
    const s = await slots();
    expect(s.every((x) => x.status === "unfilled")).toBe(true);
    for (const x of s) expect(Number(x.spent_usd)).toBeLessThanOrEqual(0.75);
    const plan = (await deliver.getPitchPlan(u.workspaceId))!;
    expect(deliver.monthView(plan, await deliver.periodSlots(u.workspaceId, plan.period_start)).open).toBe(10); // nothing used
    // The daily drip still holds: no new report opens again today.
    await deliver.runPitchPlan(u.workspaceId, 60_000);
    expect(await slots()).toHaveLength(2);
  });

  it("a business the agency names is built without a screen and uses one report", async () => {
    await enable();
    const r = await deliver.addNamedSlot(u.workspaceId, { name: "Northgate Family Dental", city: "Austin" });
    expect(r.ok).toBe(true);
    screen.pass = new Set(); // automatic reports find nothing today
    await deliver.runPitchPlan(u.workspaceId, 200_000);
    const named = (await slots()).find((x) => x.kind === "named")!;
    expect(named.status).toBe("delivered");
    expect(named.screened).toBe(0);
    const view = await getReportView(named.report_slug!);
    expect(view?.business.name).toBe("Northgate Family Dental");
  });

  it("a named report needs a report left this month", async () => {
    await enable();
    await sql("update public.pitch_plans set reports_per_month = 1 where workspace_id = $1", [u.workspaceId]);
    expect((await deliver.addNamedSlot(u.workspaceId, { name: "A", city: "Austin" })).ok).toBe(false); // name too short
    expect((await deliver.addNamedSlot(u.workspaceId, { name: "First Dental", city: "Austin" })).ok).toBe(true);
    const second = await deliver.addNamedSlot(u.workspaceId, { name: "Second Dental", city: "Austin" });
    expect(second).toMatchObject({ ok: false, status: 409 });
  });
});

describe("pitch plan: months", () => {
  it("rolls unused reports into the next month once, oldest first", () => {
    expect(rolloverAfter({ reportsPerMonth: 10, rollover: 0, used: 3 })).toBe(7);
    expect(rolloverAfter({ reportsPerMonth: 10, rollover: 4, used: 3 })).toBe(10); // the 3 came out of the 4 carried over
    expect(rolloverAfter({ reportsPerMonth: 10, rollover: 4, used: 12 })).toBe(2);
    expect(rolloverAfter({ reportsPerMonth: 10, rollover: 10, used: 0 })).toBe(10); // never more than one month's worth
  });

  it("an operator plan renews by the calendar and carries over what was not used", async () => {
    await enable();
    const past = new Date(Date.now() - 40 * 86_400_000);
    const end = new Date(Date.now() - 10 * 86_400_000);
    await sql("update public.pitch_plans set period_start = $2, period_end = $3 where workspace_id = $1", [u.workspaceId, past.toISOString(), end.toISOString()]);
    await sql("insert into public.pitch_slots (workspace_id, period_start, kind, status, niche) select $1, $2, 'auto', 'delivered', 'dentist' from generate_series(1, 3)", [u.workspaceId, past.toISOString()]);
    await deliver.runPitchPlan(u.workspaceId, 60_000);
    const plan = (await deliver.getPitchPlan(u.workspaceId))!;
    expect(new Date(plan.period_start).getTime()).toBe(end.getTime());
    expect(new Date(plan.period_end).getTime()).toBeGreaterThan(Date.now());
    expect(plan.rollover).toBe(7);
  });

  it("one run at a time holds a plan; the cron finds the plans no run holds", async () => {
    await enable();
    expect(await deliver.findActivePlans()).toContain(u.workspaceId);
    await sql("update public.pitch_plans set lease_until = now() + interval '5 minutes' where workspace_id = $1", [u.workspaceId]);
    expect(await deliver.runPitchPlan(u.workspaceId, 60_000)).toMatchObject({ ran: false });
    expect(await deliver.findActivePlans()).not.toContain(u.workspaceId);
    await sql("update public.pitch_plans set lease_until = now() - interval '1 minute' where workspace_id = $1", [u.workspaceId]);
    expect(await deliver.runPitchPlan(u.workspaceId, 60_000)).toMatchObject({ ran: true }); // an expired lease is taken over
  });
});

describe("a finished scan continues its batch", () => {
  it("continueBatchOfScan finds the open batch holding the scan and delivers the plan's report", async () => {
    const { continueBatchOfScan, createPlanBatch, discover } = await import("@/lib/prospects/batch");
    await enable();
    const [c] = (await discover({ workspaceId: u.workspaceId, funding: "plan", niche: "dentist", city: "Austin", country: "US" })).candidates;
    const batchId = await createPlanBatch({ workspaceId: u.workspaceId, niche: "dentist", city: "Austin", country: "US", candidate: c, radiusMiles: 10, mode: "search" });
    const plan = (await deliver.getPitchPlan(u.workspaceId))!;
    await sql("insert into public.pitch_slots (workspace_id, period_start, kind, status, niche, batch_id) values ($1, $2, 'auto', 'building', 'dentist', $3)", [u.workspaceId, plan.period_start, batchId]);
    // A scan of this batch, as the pingback would name it.
    await sql(`update public.prospect_batches set rows = jsonb_set(rows, '{0,maps_scan_id}', '"11111111-1111-4111-8111-111111111111"') where id = $1`, [batchId]);
    await continueBatchOfScan("11111111-1111-4111-8111-111111111111", 60_000).catch(() => undefined);
    const [b] = await sql<{ status: string }>("select status from public.prospect_batches where id = $1", [batchId]);
    expect(b.status).not.toBe("queued"); // it was picked up
    await continueBatchOfScan("22222222-2222-4222-8222-222222222222", 1_000); // a scan of no batch: nothing happens
  });
});
