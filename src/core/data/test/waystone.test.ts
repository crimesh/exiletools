import { describe, expect, it } from "vite-plus/test";
import { DANGER_MODS, scoreWaystone } from "../waystone";

// Real mod text from live trade2 listings, so the patterns are checked against the game
// rather than against the regexes' author.
const REAL_MODS = [
  "Monsters have 40% chance to Poison on Hit",
  "+50% Monster Elemental Resistances",
  "Area contains 8 additional packs of Undead",
  "Monsters fire 2 additional Projectiles",
  "Players have 40% less Recovery Rate of Life and Energy Shield",
  "Monster Damage Penetrates 20% Elemental Resistances",
  "Players are periodically Cursed with Temporal Chains",
  "Monsters deal 19% of Damage as Extra Cold",
  "Monsters have 10% increased Attack, Cast and Movement Speed",
  "Area has patches of Ignited Ground",
  "73% increased Gold found in this Area",
];

describe("scoreWaystone", () => {
  it("scores every real mod text without falling through to the unknown bucket", () => {
    const { findings } = scoreWaystone(REAL_MODS);
    const unknown = findings.filter((f) => f.reason === "unrecognised mod");
    expect(unknown.map((f) => f.text)).toEqual([]);
  });

  it("ranks a defensive-utility stack above a reward roll", () => {
    const bad = scoreWaystone([
      "Players have 40% less Recovery Rate of Life and Energy Shield",
      "Monsters deal 19% of Damage as Extra Cold",
    ]);
    const free = scoreWaystone(["73% increased Gold found in this Area"]);
    expect(bad.score).toBeGreaterThan(free.score);
    expect(bad.level).not.toBe("safe");
  });

  it("orders findings by weight so the worst mod is first", () => {
    const { findings } = scoreWaystone([
      "73% increased Gold found in this Area",
      "Players have 40% less Recovery Rate of Life and Energy Shield",
    ]);
    expect(findings[0]?.reason).toBe("flasks and leech barely work");
    expect(findings[0]?.weight).toBeGreaterThan(findings[1]!.weight);
  });

  it("treats an unknown mod as dangerous rather than free", () => {
    // A new league's mod must never read as `safe` because nobody taught us the string.
    expect(scoreWaystone(["Monsters now do something we have never seen"], 1).level).not.toBe(
      "safe",
    );
    expect(
      scoreWaystone(["Monsters now do something we have never seen"]).findings[0]?.reason,
    ).toBe("unrecognised mod");
  });

  it("counts tier, so a high tier is never safe on mods alone", () => {
    expect(scoreWaystone([], 15).score).toBeGreaterThan(scoreWaystone([], 1).score);
    expect(scoreWaystone([], 15).score).toBe(30);
  });

  it("reaches each band", () => {
    expect(scoreWaystone([], 1).level).toBe("safe");
    expect(scoreWaystone(["Monsters fire 2 additional Projectiles"], 5).level).toBe("caution");
    const deadly = scoreWaystone(REAL_MODS, 15);
    expect(deadly.level).toBe("deadly");
  });

  it("lets a severity override the table, by category", () => {
    const mods = ["Monsters fire 2 additional Projectiles", "+50% Monster Elemental Resistances"];
    const auto = scoreWaystone(mods, 1);
    const key = auto.findings.find((finding) => finding.text.includes("Projectiles"))!.key;
    // Same category on another waystone, so a profile travels.
    const other = scoreWaystone(["Monsters fire 4 additional Projectiles"], 1, { [key]: "deadly" });
    expect(other.findings[0]?.weight).toBe(30);
    expect(other.findings[0]?.reason).toMatch(/^deadly/);
    expect(other.score).toBeGreaterThan(
      scoreWaystone(["Monsters fire 4 additional Projectiles"], 1).score,
    );
    // free is a real choice, not a missing one.
    expect(
      scoreWaystone(mods, 1, { [key]: "good" }).findings.find((f) => f.key === key)?.weight,
    ).toBe(0);
  });

  it("falls back to the table when a profile holds no choice", () => {
    const mods = ["Monsters have 40% more Life"];
    const key = scoreWaystone(mods, 10).findings[0]!.key;
    const auto = scoreWaystone(mods, 10);
    // A blank means auto, not NaN on screen as a broken score.
    const back = scoreWaystone(mods, 10, { [key]: "" as never });
    expect(back.score).toBe(auto.score);
    expect(back.level).toBe(auto.level);
    expect(back.findings[0]?.reason).toBe(auto.findings[0]?.reason);
  });

  it("keys an unknown line by its text, it has no category to share", () => {
    const finding = scoreWaystone(["Something brand new"]).findings[0]!;
    expect(finding.key).toBe("text:something brand new");
  });

  it("keeps every weight non-negative and every pattern specific", () => {
    for (const mod of DANGER_MODS) {
      expect(mod.weight).toBeGreaterThanOrEqual(0);
      expect(mod.reason.length).toBeGreaterThan(0);
      // A bare /i regex with no literal text matches every line. Require 4+ chars.
      expect(mod.pattern.source.replace(/[^a-z]/gi, "").length).toBeGreaterThanOrEqual(4);
    }
  });
});

describe("waystone text parsing", () => {
  // The panel splits a pasted waystone on `--------` separators. The item name is in the first
  // block and must never be scored as a mod.
  const blocks = (text: string) => text.split(/^-{4,}$/m).slice(1);

  it("takes only the mod blocks, not the name or the usage paragraph", () => {
    const text = [
      "Item Class: Waystones",
      "Rarity: Rare",
      "Baleful Waystone",
      "Waystone (Tier 12)",
      "--------",
      "Item Level: 79",
      "--------",
      "Monsters fire 2 additional Projectiles",
      "Area has patches of Chilled Ground",
      "--------",
      "Travel to this Map by using it in a personal Map Device.",
    ].join("\n");
    const mods = blocks(text)
      .map((block) =>
        block
          .split("\n")
          .map((line) => line.trim())
          .filter(Boolean),
      )
      .filter((lines) => lines.length > 0)
      .filter(
        (lines) =>
          !lines.some((line) => /^(Item Level|Requirements|Quality|Stack Size):/.test(line)),
      )
      .filter((lines) => !lines.some((line) => line.endsWith(".")))
      .flat();
    expect(mods).toEqual([
      "Monsters fire 2 additional Projectiles",
      "Area has patches of Chilled Ground",
    ]);
    expect(scoreWaystone(mods, 12).findings.map((f) => f.reason)).not.toContain("unrecognised mod");
  });
});
