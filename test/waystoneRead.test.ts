import { describe, expect, it } from "vite-plus/test";
import { readWaystone, unrecognised, waystoneTier } from "../src/lib/waystone";

const STONE = `Item Class: Waystones
Rarity: Rare
Baleful Waystone
Waystone (Tier 12)
--------
Item Level: 79
--------
Monsters fire 2 additional Projectiles
Area has patches of Ignited Ground`;

const RING = `Item Class: Rings
Rarity: Rare
Doom Loop
Sapphire Ring
--------
+18% to Fire Resistance`;

describe("readWaystone", () => {
  it("scores a stone by its class and reads the tier", () => {
    const read = readWaystone(STONE);
    expect(read?.tier).toBe(12);
    expect(read?.findings.map((f) => f.text)).toHaveLength(2);
  });

  it("ignores any other item in a price check, even with mods", () => {
    expect(readWaystone(RING)).toBeUndefined();
  });

  it("takes a bare mod list only where the paste is meant to be a stone", () => {
    expect(readWaystone("Monsters fire 2 additional Projectiles")).toBeUndefined();
    const loose = readWaystone("Monsters fire 2 additional Projectiles", { loose: true });
    expect(loose?.tier).toBe(0);
    expect(loose?.findings[0]?.text).toContain("Projectiles");
  });

  it("ignores a trade link instead of throwing on it", () => {
    // The item parser throws "could not determine base type" on a URL, which crashed the window.
    expect(
      readWaystone("https://www.pathofexile.com/trade2/search/poe2/X/abc", { loose: true }),
    ).toBeUndefined();
    expect(readWaystone("HTTPS://example.com/x")).toBeUndefined();
  });

  it("has nothing to say about an empty paste", () => {
    expect(readWaystone("", { loose: true })).toBeUndefined();
  });

  it("applies the overrides it is handed", () => {
    const key = readWaystone(STONE)!.findings[0]!.key;
    expect(readWaystone(STONE, { overrides: { [key]: "good" } })!.score).toBeLessThan(
      readWaystone(STONE)!.score,
    );
  });
});

describe("waystoneTier", () => {
  it("reads the tier from the base line only", () => {
    expect(waystoneTier(STONE)).toBe(12);
    expect(waystoneTier("Waystone (Tier 3)")).toBe(3);
    expect(waystoneTier(RING)).toBe(0);
  });
});

describe("unrecognised", () => {
  it("counts only the lines the table did not know", () => {
    const score = readWaystone(
      "Item Class: Waystones\nRarity: Rare\nWaystone (Tier 15)\n--------\nMonsters have 20% increased Monster Damage\nSome brand new league mod\n",
      { loose: true },
    );
    expect(score).toBeDefined();
    expect(unrecognised(score!)).toBe(1);
  });

  it("is zero when every line matched a known pattern", () => {
    const score = readWaystone("Waystone (Tier 5)\nMonsters have 20% increased Monster Damage\n", {
      loose: true,
    });
    expect(unrecognised(score!)).toBe(0);
  });
});
