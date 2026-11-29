import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { closePool, createTestUser, deleteTestUsers, resetData, sql, type TestUser } from "./helpers";
import type { MapsItem } from "@/lib/providers/dataforseo";
import type { Candidate } from "@/lib/prospects/batch";

/**
 * The pitch plan's screen for a visible gap (lib/pitch/screen), on the real engine with the vendors
 * mocked: a Maps 3×3 at the plan's radius, then one AI point where Maps was weakest.
 */
const vendor = vi.hoisted(() => ({
  /** Rank of the business at each Maps point (by order of the lookups: the centre is asked like the rest). */
  rankAt: (lat: number, lng: number): number | null => (lat === 0 && lng === 0 ? 1 : 1),
  aiPoints: [] as { lat: number; lng: number }[],
  named: true,
}));
const target = (rank: number): MapsItem => ({ rank, name: "Northgate Family Dental", cid: "cid-target", placeId: null, domain: "northgate.example", url: null, phone: null, address: null, city: null, region: null, country: "US", lat: null, lng: null, category: "Dentist", rating: 4.8, reviews: 50 });
const other = (rank: number): MapsItem => ({ ...target(rank), name: `Rival Dental ${rank}`, cid: `cid-r${rank}`, domain: `rival${rank}.example` });
vi.mock("@/lib/providers/dataforseo", async (orig) => ({
  ...(await orig<typeof import("@/lib/providers/dataforseo")>()),
  mapsLive: vi.fn(async (_c: unknown, spec: { lat: number; lng: number }) => {
    const r = vendor.rankAt(spec.lat, spec.lng);
    return { items: Array.from({ length: 20 }, (_, i) => (r === i + 1 ? target(i + 1) : other(i + 1))), costUsd: 0.002 };
  }),
}));
const answer = (engine: string) => async (_key: string, _prompt: string, geo: { lat: number; lng: number }) => {
  if (engine === "openai") vendor.aiPoints.push({ lat: geo.lat, lng: geo.lng });
  const text = vendor.named ? "1. Northgate Family Dental\n2. Rival Dental 1" : "1. Rival Dental 1\n2. Rival Dental 2";
  return { engine, model: "test", text, places: [], sources: [], costUsd: 0.005, costReported: true, usage: { inputTokens: 1, outputTokens: 1, searches: 1 }, raw: {} };
};
vi.mock("@/lib/providers/openai", async (o) => ({ ...(await o<typeof import("@/lib/providers/openai")>()), askOpenAi: vi.fn(answer("openai")) }));
vi.mock("@/lib/providers/perplexity", async (o) => ({ ...(await o<typeof import("@/lib/providers/perplexity")>()), askPerplexity: vi.fn(answer("perplexity")) }));
vi.mock("@/lib/providers/gemini", async (o) => ({ ...(await o<typeof import("@/lib/providers/gemini")>()), askGemini: vi.fn(answer("gemini")) }));
vi.mock("@/lib/scans/places", async (o) => ({ ...(await o<typeof import("@/lib/scans/places")>()), fetchPlaces: vi.fn(async () => []) }));
vi.mock("@/lib/keys", async (o) => ({ ...(await o<typeof import("@/lib/keys")>()), resolveCredentials: vi.fn(async () => ({ dataforseo: { login: "t", password: "t" }, openai: "k", perplexity: "k", gemini: "k" })) }));

const { screenCandidate, PITCH_SCREEN_WORKSPACE } = await import("@/lib/pitch/screen");

const PIN = { lat: 30.3172, lng: -97.7231 };
const candidate: Candidate = { name: "Northgate Family Dental", cid: "cid-target", place_id: null, address: null, city: "Austin", region: "TX", country: "US", website: "https://northgate.example", phone: null, lat: PIN.lat, lng: PIN.lng, category: "Dentist", rating: 4.8, reviews: 50, rank: 3 };
let u: TestUser;

beforeAll(async () => {
  delete process.env.RANKBYAI_MOCK_PROVIDERS;
  await resetData();
});
beforeEach(async () => {
  await resetData();
  u = await createTestUser("pitchscreen");
  vendor.aiPoints = [];
  vendor.named = true;
});
afterAll(async () => {
  await resetData();
  await deleteTestUsers();
  await closePool();
});

const run = () => screenCandidate({ slotId: "33333333-3333-4333-8333-333333333333", candidate, niche: "dentist", radiusMiles: 10, budgetMs: 120_000 });

describe("pitch screen", () => {
  it("passes a business that drops out of the Maps top 3 a few miles out, and asks AI where Maps was weakest", async () => {
    // #1 near the pin, out of the top 3 to the north (#9) and the south (not in the top 20).
    vendor.rankAt = (lat) => (lat > PIN.lat + 0.1 ? 9 : lat < PIN.lat - 0.1 ? null : 1);
    const r = await run();
    expect(r.verdict.maps).toBe(true);
    expect(r.verdict.mapsOuterMisses).toBe(6);
    expect(r.verdict.passed).toBe(true);
    expect(r.verdict.summary).toMatch(/top 3 at 6 of 8 points 10 miles out/);
    // The AI point is one of the southern points (not ranked there).
    expect(vendor.aiPoints).toHaveLength(1);
    expect(vendor.aiPoints[0].lat).toBeLessThan(PIN.lat - 0.1);
    expect(r.costUsd).toBeGreaterThan(0);
    // Everything ran in the screening workspace, labelled, and nothing in the agency's.
    const scans = await sql<{ workspace_id: string; label: string; funding: string }>("select workspace_id, label, funding from public.scans");
    expect(scans).toHaveLength(2);
    for (const s of scans) expect(s).toMatchObject({ workspace_id: PITCH_SCREEN_WORKSPACE, label: "pitch_screen:33333333-3333-4333-8333-333333333333", funding: "plan" });
    expect(await sql("select 1 from public.businesses where workspace_id = $1", [u.workspaceId])).toEqual([]);
    const spend = await sql<{ funding: string }>("select distinct funding from public.spend_log");
    expect(spend).toEqual([{ funding: "plan" }]);
  });

  it("passes a business the assistants leave out, even when Maps looks fine", async () => {
    vendor.rankAt = () => 1;
    vendor.named = false;
    const r = await run();
    expect(r.verdict).toMatchObject({ maps: false, ai: true, passed: true });
  });

  it("drops a business that is strong on both", async () => {
    vendor.rankAt = () => 2;
    vendor.named = true;
    const r = await run();
    expect(r.verdict).toMatchObject({ maps: false, ai: false, passed: false });
  });
});
