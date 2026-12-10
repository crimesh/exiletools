import { describe, expect, it } from "vite-plus/test";
import { scoreWaystone } from "../src/core/data";
import { byDanger, modWeight } from "../src/lib/waystone";

// scoreWaystone plus the tier, the shape the screen works with.
const score = (mods: string[], tier = 15) => ({ ...scoreWaystone(mods, tier), tier });

describe("modWeight", () => {
  it("takes the tier out, so two t15 maps compare on mods alone", () => {
    const mild = score(["Monsters have 10% increased Attack Speed"]);
    const awful = score(["Players have 40% less Recovery Rate of Life and Energy Shield"]);
    expect(mild.score).toBeGreaterThan(30);
    expect(awful.score).toBeGreaterThan(mild.score);
    // The tier cancels, so the difference is the mods.
    expect(modWeight(awful) - modWeight(mild)).toBe(awful.score - mild.score);
  });

  it("is zero for a tier with nothing scored", () => {
    expect(modWeight(score([], 15))).toBe(0);
  });
});

describe("byDanger", () => {
  const row = (mods: string[], amount: number) => ({ score: score(mods), price: { amount } });

  it("puts the worst mods first and breaks a tie on price", () => {
    const mild = row(["Monsters have 10% increased Attack Speed"], 1);
    const awful = row(["Players have 40% less Recovery Rate of Life and Energy Shield"], 5);
    const cheaperAwful = { ...awful, price: { amount: 2 } };
    const sorted = byDanger([mild, awful, cheaperAwful]);
    expect(sorted[0]?.price?.amount).toBe(2);
    expect(sorted.at(-1)).toBe(mild);
  });

  it("leaves the input alone", () => {
    const rows = [row(["Monsters have 10% increased Attack Speed"], 1), row([], 3)];
    byDanger(rows);
    expect(rows[0]?.price?.amount).toBe(1);
  });
});
