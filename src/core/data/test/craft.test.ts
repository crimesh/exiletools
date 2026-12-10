import { describe, expect, it } from "vite-plus/test";
import {
  catalystsFor,
  chaosChance,
  confidence,
  groupChances,
  matchMods,
  orbsFor,
  targetChance,
  targetChances,
  type CraftTier,
  type Target,
} from "../craft";

/** A small pool with both sides: 5 prefix groups over weight 37, 4 suffix over weight 29. */
function helm(): CraftTier[] {
  const tier = (
    id: string,
    type: "Prefix" | "Suffix",
    group: string,
    text: string,
    level: number,
    weight: number,
  ): CraftTier => ({
    id,
    type,
    group,
    text,
    level,
    weight,
    tags: [],
  });
  return [
    tier("life8", "Prefix", "IncreasedLife", "+(150-174) to maximum Life", 80, 4),
    tier("life4", "Prefix", "IncreasedLife", "+(100-119) to maximum Life", 40, 6),
    tier("mana", "Prefix", "IncreasedMana", "+(120-149) to maximum Mana", 80, 10),
    tier("accuracy", "Prefix", "IncreasedAccuracy", "+(500-600) to Accuracy Rating", 80, 9),
    tier("armour", "Prefix", "LocalPhysicalDamageReductionRating", "+(191-221) to Armour", 80, 8),
    tier("fire8", "Suffix", "FireResistance", "+(36-40)% to Fire Resistance", 80, 4),
    tier("fire3", "Suffix", "FireResistance", "+(21-25)% to Fire Resistance", 50, 3),
    tier("cold", "Suffix", "ColdResistance", "+(36-40)% to Cold Resistance", 80, 7),
    tier("lightning", "Suffix", "LightningResistance", "+(36-40)% to Lightning Resistance", 80, 7),
    tier("strength", "Suffix", "Strength", "+(30-34) to Strength", 80, 8),
  ];
}

const life: Target = {
  group: "IncreasedLife",
  text: "life",
  side: "prefix",
  tiers: ["life"],
  atLeast: "any",
};
const mana: Target = {
  group: "IncreasedMana",
  text: "mana",
  side: "prefix",
  tiers: ["mana"],
  atLeast: "any",
};
const fire: Target = {
  group: "FireResistance",
  text: "fire",
  side: "suffix",
  tiers: ["fire"],
  atLeast: "any",
};

describe("groupChances", () => {
  it("sums a group over its tiers and shares out the side pool", () => {
    const groups = groupChances(helm());
    const lifeGroup = groups.get("IncreasedLife")!;
    expect(lifeGroup.side).toBe("prefix");
    expect(lifeGroup.chance).toBeCloseTo(10 / 37, 10);
    expect(lifeGroup.tiers.map((tier) => tier.level)).toEqual([80, 40]);
    expect(lifeGroup.tiers[0]!.share).toBeCloseTo(0.4, 10);

    const suffixTotal = 4 + 3 + 7 + 7 + 8;
    expect(groups.get("FireResistance")!.chance).toBeCloseTo(7 / suffixTotal, 10);
  });
});

describe("targetChance", () => {
  const groups = groupChances(helm());

  it("is the whole group when any tier will do", () => {
    expect(targetChance({ ...fire, atLeast: "any" }, groups)).toBeCloseTo(
      groups.get("FireResistance")!.chance,
      10,
    );
  });

  it("narrows to the number of tiers the player accepts", () => {
    const group = groups.get("IncreasedLife")!;
    // atLeast counts tiers: 1 the best only, 2 the best two, 'any' all.
    expect(targetChance({ ...life, atLeast: 1 }, groups)).toBeCloseTo(
      group.chance * group.tiers[0]!.share,
      10,
    );
    expect(targetChance({ ...life, atLeast: 2 }, groups)).toBeCloseTo(group.chance, 10);
    expect(targetChance({ ...life, atLeast: "any" }, groups)).toBeCloseTo(group.chance, 10);
    expect(targetChance({ ...life, atLeast: 0 }, groups)).toBe(0);
    expect(targetChance({ ...life, group: "nope" }, groups)).toBe(0);
  });

  it("shrinks with the item level, because the pool loses its top tiers", () => {
    const low = groupChances(helm().filter((tier) => tier.level <= 40));
    expect(low.get("IncreasedLife")!.tiers).toHaveLength(1);
    // At ilvl 40 the best tier left is the old second one.
    expect(targetChance({ ...life, atLeast: 1 }, low)).toBeCloseTo(
      low.get("IncreasedLife")!.chance,
      10,
    );
  });
});

describe("chaosChance", () => {
  const groups = groupChances(helm());

  it("is the coin flip for the side, then that side's share of the pool", () => {
    expect(chaosChance([life], groups)).toBeCloseTo(groups.get("IncreasedLife")!.chance / 2, 10);
    expect(chaosChance([fire], groups)).toBeCloseTo(groups.get("FireResistance")!.chance / 2, 10);
  });

  it("adds the mods on one side, and averages the two sides", () => {
    const prefix = groups.get("IncreasedLife")!.chance + groups.get("IncreasedMana")!.chance;
    const suffix = groups.get("FireResistance")!.chance;
    expect(chaosChance([life, mana, fire], groups)).toBeCloseTo((prefix + suffix) / 2, 10);
    // Every prefix in the pool makes a prefix orb a certainty, so 1/2.
    const everything = [...groups.values()]
      .filter((group) => group.side === "prefix")
      .map((group) => ({ ...life, group: group.group }));
    expect(chaosChance(everything, groups)).toBeCloseTo(0.5, 10);
  });

  it("is zero with nothing picked", () => {
    expect(chaosChance([], groups)).toBe(0);
  });

  it("is the same question whatever order the mods were picked in", () => {
    expect(chaosChance([life, fire], groups)).toBeCloseTo(chaosChance([fire, life], groups), 12);
  });
});

describe("the orbs it takes", () => {
  const groups = groupChances(helm());

  it("is one over the odds of a single orb", () => {
    expect(1 / chaosChance([life, fire], groups)).toBeCloseTo(
      1 / chaosChance([fire, life], groups),
      10,
    );
  });

  it("is endless when nothing can land", () => {
    expect(chaosChance([], groups)).toBe(0);
  });
});

describe("matchMods", () => {
  const groups = groupChances(helm());

  it("ignores the numbers a player does not type", () => {
    expect(matchMods("life", groups)[0]!.group).toBe("IncreasedLife");
    expect(matchMods("+80 to maximum life", groups)[0]!.group).toBe("IncreasedLife");
    expect(matchMods("MAXIMUM LIFE", groups)[0]!.group).toBe("IncreasedLife");
  });

  it("needs every typed word, and says nothing when the pool has no match", () => {
    expect(matchMods("fire resistance", groups).map((hit) => hit.group)).toEqual([
      "FireResistance",
    ]);
    expect(matchMods("fire resistance spell", groups)).toEqual([]);
    expect(matchMods("   ", groups)).toEqual([]);
    expect(matchMods("nonsense", groups)).toEqual([]);
  });

  it("lists the likeliest group first", () => {
    const hits = matchMods("resistance", groups).map((hit) => hit.group);
    expect(hits).toContain("FireResistance");
    expect(hits.indexOf("FireResistance")).toBeLessThan(hits.indexOf("ColdResistance"));
  });

  it("carries every tier of the group so the screen can offer a choice", () => {
    const [hit] = matchMods("fire resistance", groups);
    expect(hit!.tiers).toEqual(["+(36-40)% to Fire Resistance", "+(21-25)% to Fire Resistance"]);
    expect(hit!.text).toBe(hit!.tiers[0]);
    expect(hit!.side).toBe("suffix");
  });
});

describe("a parked mod", () => {
  const groups = groupChances(helm());

  it("stops counting without losing its tier", () => {
    const parked: Target = { ...fire, on: false };
    expect(chaosChance([parked], groups)).toBe(0);
    expect(chaosChance([life, parked], groups)).toBeCloseTo(chaosChance([life], groups), 12);
    expect(chaosChance([{ ...parked, on: true }], groups)).toBeCloseTo(
      chaosChance([fire], groups),
      12,
    );
  });

  it("is only parked when it says so", () => {
    // A target with no flag counts: the flag is an opt-out, not an opt-in.
    const { on, ...plain } = fire;
    void on;
    expect(chaosChance([plain], groups)).toBeCloseTo(chaosChance([fire], groups), 12);
  });
});

describe("mod types and catalysts", () => {
  /** Two life tiers that both carry `life`, plus one that carries nothing. */
  function pool(): CraftTier[] {
    return [
      {
        id: "life8",
        type: "Prefix",
        group: "IncreasedLife",
        text: "+(150-174) to maximum Life",
        level: 80,
        weight: 4,
        tags: ["life", "resource"],
      },
      {
        id: "life4",
        type: "Prefix",
        group: "IncreasedLife",
        text: "+(100-119) to maximum Life",
        level: 40,
        weight: 6,
        tags: ["life", "resource"],
      },
      {
        id: "attack",
        type: "Suffix",
        group: "GlobalIncreaseMeleeSkillGemLevel",
        text: "+3 to Level of all Melee Skills",
        level: 75,
        weight: 3,
        tags: ["attack", "gem"],
      },
      {
        id: "crit",
        type: "Suffix",
        group: "CriticalStrikeChance",
        text: "(30-34)% increased Critical Hit Chance",
        level: 80,
        weight: 5,
        tags: [],
      },
    ];
  }
  const groups = groupChances(pool());

  it("lists the tags every tier of a group shares, prettified", () => {
    expect(groups.get("IncreasedLife")!.tags).toEqual(["Life"]);
    expect(groups.get("GlobalIncreaseMeleeSkillGemLevel")!.tags).toEqual(["Attack", "Gem"]);
    expect(groups.get("CriticalStrikeChance")!.tags).toEqual([]);
  });

  it("drops a tag the group already says with a more specific one", () => {
    const groups = groupChances([
      {
        id: "fire",
        type: "Suffix",
        group: "FireResistance",
        text: "x",
        level: 1,
        weight: 1,
        tags: ["elemental_resistance", "fire_resistance", "elemental", "fire", "resistance"],
      },
    ]);
    // The two-word tag is the answer, loose fire and resistance repeat it.
    expect(groups.get("FireResistance")!.tags).toEqual(["Fire resistance"]);
    expect(groups.get("FireResistance")!.catalyst).toBe("Xoph's Catalyst");
  });

  it("drops a tag that only some tiers carry", () => {
    const mixed = groupChances([
      {
        id: "a",
        type: "Prefix",
        group: "G",
        text: "x",
        level: 1,
        weight: 1,
        tags: ["attack", "gem"],
      },
      { id: "b", type: "Prefix", group: "G", text: "y", level: 2, weight: 1, tags: ["attack"] },
    ]);
    expect(mixed.get("G")!.tags).toEqual(["Attack"]);
  });

  it("names the catalyst a type needs, and none for a mod quality cannot touch", () => {
    expect(catalystsFor(["attack"])).toEqual(["Reaver Catalyst"]);
    expect(catalystsFor(["Attack", "Gem"])).toEqual(["Reaver Catalyst"]);
    expect(catalystsFor(["life", "resource"])).toEqual(["Flesh Catalyst"]);
    // The defence catalyst covers every defence tag.
    expect(catalystsFor(["energyshield"])).toEqual(["Carapace Catalyst"]);
    expect(catalystsFor(["critical"])).toEqual([]);
    expect(catalystsFor([])).toEqual([]);
  });

  it("says which catalyst on every match it reports", () => {
    const [life] = matchMods("maximum life", groups);
    expect(life!.tags).toEqual(["Life"]);
    expect(life!.catalysts).toEqual(["Flesh Catalyst"]);
    const [melee] = matchMods("melee skills", groups);
    expect(melee!.catalysts).toEqual(["Reaver Catalyst"]);
    const [crit] = matchMods("critical", groups);
    expect(crit!.catalysts).toEqual([]);
  });
});

describe("confidence", () => {
  it("is the chance n orbs have given you one of the targets", () => {
    // 1% an orb: a hundred orbs is not a certainty, it is 63%.
    expect(confidence(0.01, 100)).toBeCloseTo(1 - Math.pow(0.99, 100), 12);
    expect(confidence(0.01, 100)).toBeCloseTo(0.634, 3);
    expect(confidence(0.5, 1)).toBeCloseTo(0.5, 12);
    expect(confidence(0.5, 0)).toBe(0);
    expect(confidence(1, 1)).toBe(1);
    expect(confidence(0, 500)).toBe(0);
  });

  it("inverts into the orbs a confidence needs", () => {
    for (const level of [0.5, 0.63243, 0.9, 0.99]) {
      const orbs = orbsFor(0.0117234, level);
      expect(confidence(0.0117234, orbs)).toBeGreaterThanOrEqual(level);
      // one fewer falls short, so this is the smallest count that reaches it.
      expect(confidence(0.0117234, orbs - 1)).toBeLessThan(level);
    }
    expect(orbsFor(0, 0.99)).toBe(Infinity);
    expect(orbsFor(1, 0.99)).toBe(1);
  });

  it("agrees with their worked example in shape", () => {
    // 1 in 1737 per slot, three targets, six mods a rare: ~0.343% an orb, ~63% by 579.
    const perOrb = (3 / 1737) * 6;
    expect(perOrb).toBeCloseTo(0.010363, 5);
    expect(confidence(perOrb, 175)).toBeCloseTo(0.838, 2);
  });
});

describe("targetChances", () => {
  const groups = groupChances(helm());

  it("reports each target on its own, and shows the tier the player accepted", () => {
    const [lifeRow] = targetChances([{ ...life, atLeast: 1 }], groups);
    expect(lifeRow!.perSlot).toBeCloseTo(targetChance({ ...life, atLeast: 1 }, groups), 12);
    expect(lifeRow!.text).toBe("+(150-174) to maximum Life");
  });

  it("leaves parked targets out", () => {
    expect(targetChances([{ ...life, on: false }, fire], groups).map((row) => row.group)).toEqual([
      "FireResistance",
    ]);
  });
});
