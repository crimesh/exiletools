import { describe, expect, it } from "vite-plus/test";
import { weighedShare, type CraftTier } from "../craft";
import weights from "../weights.json";

const tier = (weight: number, weighed: boolean): CraftTier => ({
  id: "x",
  type: "Suffix",
  group: "G",
  text: "x",
  level: 1,
  weight,
  weighed,
  tags: [],
});

describe("the fixture", () => {
  it("carries the game weights poe2db publishes, not PoB flat ones", () => {
    // 1.0 trimmed the pool from 1558 mods to 1150, so this is a floor with room, not a target:
    // losing a few hundred more at once means the join against poe2db's rows broke.
    expect(Object.keys(weights.weights).length).toBeGreaterThan(1000);
    expect(new Set(Object.values(weights.baseSlot)).size).toBeGreaterThan(45);
    // A tier-1 mod is not the same weight as a tier-3 of the same group.
    expect(weights.weights.GlobalMeleeSkillGemLevel1!.Amulets).toBe(500);
    expect(weights.weights.GlobalMeleeSkillGemLevel2!.Amulets).toBe(250);
    expect(weights.weights.GlobalMeleeSkillGemLevel3!.Amulets).toBe(100);
  });

  it("maps every weighted base to a slot that has weights", () => {
    const withWeights = new Set(
      Object.values(weights.weights).flatMap((bySlot) => Object.keys(bySlot)),
    );
    const orphans = Object.entries(weights.baseSlot).filter(([, slot]) => !withWeights.has(slot));
    expect(orphans.map(([base]) => base)).toEqual([]);
  });

  it("weights are positive integers from a real spread, not PoB's flat 1", () => {
    const values = new Map<number, number>();
    for (const bySlot of Object.values(weights.weights)) {
      for (const weight of Object.values(bySlot)) {
        expect(Number.isInteger(weight) && weight > 0).toBe(true);
        values.set(weight, (values.get(weight) ?? 0) + 1);
      }
    }
    // A tier really can weigh 1 (bases it barely rolls on), but the pool has many distinct
    // weights and most mass sits well above 1, which is the whole point.
    expect(values.size).toBeGreaterThan(5);
    const ones = values.get(1) ?? 0;
    const total = [...values.values()].reduce((sum, count) => sum + count, 0);
    expect(ones / total).toBeLessThan(0.4);
  });

  it("the amulet pool is ~168k, not the 128 PoB flat weights imply", () => {
    const bySlot = weights.weights as Record<string, Record<string, number>>;
    const sum = Object.values(bySlot).reduce((total, slot) => total + (slot.Amulets ?? 0), 0);
    expect(sum).toBeGreaterThan(100_000);
  });
});

describe("weighedShare", () => {
  it("says what fraction of the pool carries real weights", () => {
    expect(weighedShare([])).toBe(0);
    expect(weighedShare([tier(1, true), tier(1, true)])).toBe(1);
    expect(weighedShare([tier(1, true), tier(1, false)])).toBe(0.5);
    expect(weighedShare([tier(1, false)])).toBe(0);
  });

  it("treats a tier without the flag as flat", () => {
    const flat = { ...tier(1, false) };
    delete flat.weighed;
    expect(weighedShare([flat])).toBe(0);
  });
});
