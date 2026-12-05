import { describe, expect, it } from "vitest";
import { next, shipped } from "@/data/roadmap";
import { PITCH_TIERS } from "@/lib/pitch/rules";

const items = (state: { packsOpen: boolean; pitchOpen: boolean }) => shipped(state).flatMap((r) => r.items);
const pitchShipped = (state: { packsOpen: boolean; pitchOpen: boolean }) => items(state).some((i) => i.startsWith("Pitch plan:"));
const pitchNext = (state: { packsOpen: boolean; pitchOpen: boolean }) => next(state).some((n) => n.title.startsWith("Pitch plan"));

describe("/roadmap follows what is on sale", () => {
  it("lists the pitch plan as shipped, not next, while it is on sale (as /pricing shows it)", () => {
    const on = { packsOpen: true, pitchOpen: true };
    expect(pitchShipped(on)).toBe(true);
    expect(pitchNext(on)).toBe(false);
    const line = items(on).find((i) => i.startsWith("Pitch plan:"))!;
    expect(line).toContain(`$${PITCH_TIERS.pitch_10.priceUsd} for ${PITCH_TIERS.pitch_10.reports}`);
    expect(line).toContain(`$${PITCH_TIERS.pitch_30.priceUsd} for ${PITCH_TIERS.pitch_30.reports}`);
  });

  it("keeps it under next, and out of shipped, while it is switched off", () => {
    const off = { packsOpen: true, pitchOpen: false };
    expect(pitchShipped(off)).toBe(false);
    expect(pitchNext(off)).toBe(true);
  });

  it("still gates scan packs on their own switch", () => {
    const packs = (packsOpen: boolean) => items({ packsOpen, pitchOpen: false }).some((i) => i.startsWith("Scan packs"));
    expect(packs(true)).toBe(true);
    expect(packs(false)).toBe(false);
  });
});
