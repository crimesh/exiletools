import { describe, expect, it } from "vite-plus/test";
import {
  buildStatIndex,
  matchStat,
  normalizeStatText,
  parseStatsPayload,
  placeholderCount,
  typeRank,
  type TradeStat,
} from "../stats";
import { buildQuery, comparableValue, propertyFilters, rollFloor } from "../query";
import { parseItemText } from "../parse";
import { ADVANCED_UNIQUE, RARE_RING } from "./fixtures/items";

/** Trimmed copy of the real payload shape: grouped, and `text` has no sign. Captured from
 * GET /api/trade2/data/stats on 2026-11-25. */
const PAYLOAD = {
  result: [
    {
      id: "pseudo",
      label: "Pseudo",
      entries: [
        {
          id: "pseudo.pseudo_total_fire_resistance",
          text: "#% total to Fire Resistance",
          type: "pseudo",
        },
      ],
    },
    {
      id: "explicit",
      label: "Explicit",
      entries: [
        { id: "explicit.stat_3299347043", text: "# to maximum Life", type: "explicit" },
        { id: "explicit.stat_3372524247", text: "#% to Fire Resistance", type: "explicit" },
        {
          id: "explicit.stat_3032590688",
          text: "Adds # to # Physical Damage to Attacks",
          type: "explicit",
        },
        { id: "explicit.stat_4220027924", text: "#% to Cold Resistance", type: "explicit" },
        { id: "explicit.stat_2923486259", text: "#% to Chaos Resistance", type: "explicit" },
      ],
    },
    {
      id: "implicit",
      label: "Implicit",
      entries: [
        { id: "implicit.stat_3372524247", text: "#% to Fire Resistance", type: "implicit" },
        { id: "implicit.stat_4220027924", text: "#% to Cold Resistance", type: "implicit" },
      ],
    },
    {
      id: "rune",
      label: "Augment",
      entries: [{ id: "rune.stat_3372524247", text: "#% to Fire Resistance", type: "augment" }],
    },
  ],
};

const STATS: TradeStat[] = parseStatsPayload(PAYLOAD);

describe("parseStatsPayload", () => {
  it("flattens the grouped payload", () => {
    expect(STATS).toHaveLength(9);
    // Asserted by id, not by index: adding a fixture entry must not shuffle this test.
    expect(STATS.find((stat) => stat.id === "explicit.stat_3299347043")).toEqual({
      id: "explicit.stat_3299347043",
      text: "# to maximum Life",
      type: "explicit",
    });
  });

  it("throws a clear error on an unexpected body", () => {
    expect(() => parseStatsPayload({})).toThrow(/result/);
  });

  it("ignores entries without id/text instead of producing half-entries", () => {
    const flat = parseStatsPayload({
      result: [{ entries: [{ id: "x" }, { id: "y", text: "# foo" }] }],
    });
    expect(flat).toHaveLength(1);
    expect(flat[0]?.id).toBe("y");
  });
});

describe("normalizeStatText", () => {
  it("strips the sign, because the API text has none", () => {
    expect(normalizeStatText("+18 to maximum Life")).toBe("# to maximum Life");
    expect(normalizeStatText("+31% to Fire Resistance")).toBe("#% to Fire Resistance");
  });

  it("normalizes negative and decimal rolls", () => {
    expect(normalizeStatText("-10% to Fire Resistance")).toBe("#% to Fire Resistance");
    expect(normalizeStatText("+2.5% to Critical Strike Chance")).toBe(
      "#% to Critical Strike Chance",
    );
    expect(normalizeStatText("−7% to Cold Resistance")).toBe("#% to Cold Resistance");
  });

  it("preserves multi-placeholder wording", () => {
    expect(normalizeStatText("Adds 4 to 9 Physical Damage to Attacks")).toBe(
      "Adds # to # Physical Damage to Attacks",
    );
    expect(placeholderCount(normalizeStatText("Adds 4 to 9 Physical Damage to Attacks"))).toBe(2);
  });

  it("collapses whitespace", () => {
    expect(normalizeStatText("  +18   to maximum   Life ")).toBe("# to maximum Life");
  });
});

describe("typeRank", () => {
  it("orders explicit before implicit before rune", () => {
    expect(typeRank("explicit")).toBeLessThan(typeRank("implicit"));
    expect(typeRank("implicit")).toBeLessThan(typeRank("augment"));
    expect(typeRank("nonsense")).toBeGreaterThan(typeRank("pseudo"));
  });
});

describe("matchStat", () => {
  const index = buildStatIndex(STATS);

  it("matches a signed item line against unsigned API text", () => {
    const match = matchStat(index, "+18 to maximum Life");
    expect(match?.stat.id).toBe("explicit.stat_3299347043");
    expect(match?.values).toEqual([18]);
  });

  it("extracts both values of a two-placeholder mod", () => {
    const match = matchStat(index, "Adds 4 to 9 Physical Damage to Attacks");
    expect(match?.stat.id).toBe("explicit.stat_3032590688");
    expect(match?.values).toEqual([4, 9]);
  });

  it("prefers explicit when several types share wording, and reports the rest", () => {
    const match = matchStat(index, "+31% to Fire Resistance");
    expect(match?.stat.type).toBe("explicit");
    expect(match?.alternatives.map((a) => a.type)).toEqual(["implicit", "augment"]);
  });

  it("honours an explicit type preference", () => {
    expect(matchStat(index, "+31% to Fire Resistance", "augment")?.stat.type).toBe("augment");
  });

  it("returns undefined for unknown wording", () => {
    expect(matchStat(index, "Grants Level 20 Fireball Skill")).toBeUndefined();
  });

  it("rejects a line whose number count does not match the template", () => {
    expect(matchStat(index, "Adds 5 to maximum Life")).toBeUndefined();
  });
});

describe("comparableValue / rollFloor", () => {
  it("uses the midpoint for multi-value mods, matching the API", () => {
    expect(comparableValue([4, 9])).toBe(6.5);
    expect(comparableValue([18])).toBe(18);
  });

  it("floors a positive roll by tolerance", () => {
    expect(rollFloor(18, 0.9)).toBe(16);
    expect(rollFloor(31, 0.9)).toBe(27);
  });

  it("widens negative rolls away from zero, because more negative is worse", () => {
    expect(rollFloor(-10, 0.9)).toBe(-11);
    // -10 * 1.1 is -11.000000000000002. The float guard must not turn this into -12
    expect(rollFloor(-10, 0.9)).toBeGreaterThan(-12);
  });
});

describe("buildQuery", () => {
  const index = buildStatIndex(STATS);

  it("builds a search body from a real rare", () => {
    const plan = buildQuery(parseItemText(RARE_RING), index);
    expect(plan.query.query.type).toBe("Sapphire Ring");
    expect(plan.query.query.status.option).toBe("online");
    expect(plan.query.sort.price).toBe("asc");

    const ids = (plan.query.query.stats[0]?.filters ?? []).map((f) => f.id);
    expect(ids).toContain("explicit.stat_3032590688");
    expect(ids).toContain("explicit.stat_3299347043");
    expect(plan.skipped).toEqual([]);
  });

  it("filters an implicit as implicit, not as explicit", () => {
    // A wrong type here is invisible locally and yields 0 live results: measured on a real
    // Sapphire Ring, where cold resistance is the base implicit.
    const plan = buildQuery(parseItemText(RARE_RING), index);
    const ids = (plan.query.query.stats[0]?.filters ?? []).map((f) => f.id);
    expect(ids).toContain("implicit.stat_4220027924");
    expect(ids).not.toContain("explicit.stat_4220027924");
  });

  it("keeps an explicit line explicit even when an implicit shares its wording", () => {
    // Fire resistance exists as explicit, implicit and rune in the real payload: the explicit
    // line must not be captured by type ordering.
    const plan = buildQuery(parseItemText(RARE_RING), index);
    const fire = plan.query.query.stats[0]?.filters.find((f) => f.id.endsWith("stat_3372524247"));
    expect(fire?.id).toBe("explicit.stat_3372524247");
    expect(fire?.value).toEqual({ min: 27 });
  });

  it("sends the bounds the user typed instead of the roll it read", () => {
    const plan = buildQuery(parseItemText(RARE_RING), index, {
      bounds: { "+31% to Fire Resistance": { min: 40, max: 45 } },
    });
    const fire = plan.query.query.stats[0]?.filters.find(
      (f) => f.id === "explicit.stat_3372524247",
    );
    expect(fire?.value).toEqual({ min: 40, max: 45 });
  });

  it("sends presence only when the user cleared the minimum", () => {
    // `''` is the one thing the derived roll cannot say: has the mod, any roll. A `value` with
    // no numbers would go as `{min: undefined}` and the API would keep its default.
    const plan = buildQuery(parseItemText(RARE_RING), index, {
      bounds: { "+31% to Fire Resistance": { min: "", max: "" } },
    });
    const fire = plan.query.query.stats[0]?.filters.find(
      (f) => f.id === "explicit.stat_3372524247",
    );
    expect(fire).toEqual({ id: "explicit.stat_3372524247" });
  });

  it("offers the derived roll as the starting point of the inputs", () => {
    const plan = buildQuery(parseItemText(RARE_RING), index);
    const fire = plan.candidates.find((c) => c.line === "+31% to Fire Resistance");
    expect(fire?.derived.value?.min).toBe(27);
  });

  it("filters on a minimum only (better items must still match)", () => {
    const plan = buildQuery(parseItemText(RARE_RING), index, { rollTolerance: 0.9 });
    const filters = plan.query.query.stats[0]?.filters ?? [];
    for (const filter of filters) expect(filter.value?.max).toBeUndefined();
    const life = filters.find((f) => f.id === "explicit.stat_3299347043");
    expect(life?.value?.min).toBe(16); // floor(18 * 0.9)
  });

  it("uses the midpoint for the physical damage range (4-9 → min 5)", () => {
    const plan = buildQuery(parseItemText(RARE_RING), index, { rollTolerance: 0.9 });
    const phys = plan.query.query.stats[0]?.filters.find(
      (f) => f.id === "explicit.stat_3032590688",
    );
    expect(phys?.value?.min).toBe(5); // floor(6.5 * 0.9)
  });

  it("matches a unique by name and base", () => {
    const uniqueStats = buildStatIndex([
      { id: "explicit.stat_1", text: "Cannot be Frozen", type: "explicit" },
      { id: "explicit.stat_2", text: "#% to Cold Resistance", type: "explicit" },
    ]);
    const item = parseItemText(`Item Class: Boots
Rarity: Unique
Wanderlust
Wrapped Sandals
--------
Item Level: 82
--------
+30% to Cold Resistance
Cannot be Frozen
`);
    const plan = buildQuery(item, uniqueStats);
    expect(plan.query.query.name).toBe("Wanderlust");
    expect(plan.query.query.type).toBe("Wrapped Sandals");
    expect(plan.used).toHaveLength(2);
  });

  it("filters a binary mod by presence, with no value", () => {
    const binary = buildStatIndex([
      { id: "explicit.stat_frozen", text: "Cannot be Frozen", type: "explicit" },
    ]);
    const item = parseItemText(`Item Class: Boots
Rarity: Unique
Wanderlust
Wrapped Sandals
--------
Item Level: 82
--------
Cannot be Frozen
`);
    const plan = buildQuery(item, binary);
    expect(plan.used).toHaveLength(1);
    expect(plan.skipped).toEqual([]);
    const filter = plan.query.query.stats[0]?.filters[0];
    expect(filter?.id).toBe("explicit.stat_frozen");
    expect(filter?.value).toBeUndefined();
  });

  it("sends one stat per line, so six mods stay under the API limit", () => {
    // Measured on the live API: six per-line `count` groups is a 400 "Query is too complex",
    // while one `and` group of six filters answers fine. Several stat ids for one wording would
    // break that if all were sent.
    const plan = buildQuery(parseItemText(RARE_RING), index);
    expect(plan.query.query.stats).toHaveLength(1);
    expect(plan.query.query.stats[0]?.type).toBe("and");
    expect(plan.query.query.stats[0]?.filters).toHaveLength(5);
    // Fire resistance is explicit, implicit and rune in the payload: only the explicit one goes.
    expect(
      plan.query.query.stats[0]?.filters.filter((f) => f.id.endsWith("stat_3372524247")),
    ).toHaveLength(1);
    const fire = plan.candidates.find((c) => c.line === "+31% to Fire Resistance");
    expect(fire?.labels).toEqual(["explicit", "implicit", "augment"]);
  });

  it("uses the picked stat for a line, and leaves the others out", () => {
    // The game prints `84% increased Evasion Rating` for the armour's own evasion, which the API
    // files as `(Local)`. A wrong pick silently finds nothing, so the overlay lets the user swap.
    const plan = buildQuery(parseItemText(RARE_RING), index, {
      pick: { "+31% to Fire Resistance": 2 },
    });
    const ids = (plan.query.query.stats[0]?.filters ?? []).map((f) => f.id);
    expect(ids).toContain("rune.stat_3372524247");
    expect(ids).not.toContain("explicit.stat_3372524247");
    expect(plan.candidates.find((c) => c.line === "+31% to Fire Resistance")?.pick).toBe(2);
  });

  it("leaves an ignored line out, and says why the rest were dropped", () => {
    const plan = buildQuery(parseItemText(RARE_RING), index, { ignore: ["+18 to maximum Life"] });
    const ids = (plan.query.query.stats[0]?.filters ?? []).map((f) => f.id);
    expect(ids).not.toContain("explicit.stat_3299347043");
    expect(plan.candidates.find((c) => c.line === "+18 to maximum Life")?.disabled).toBe(true);
    // Still listed as a candidate: the overlay shows it unchecked, not missing.
    expect(plan.candidates).toHaveLength(5);
  });

  it("sends no stat group when every line is left out", () => {
    // What the overlay does when all mods are switched off: search the base alone. An empty `and`
    // group is not worth risking a 400 for.
    const lines = parseItemText(RARE_RING).modLines.map((line) => line.text);
    const plan = buildQuery(parseItemText(RARE_RING), index, { ignore: lines });
    expect(plan.query.query.stats).toEqual([]);
    expect(plan.query.query.type).toBe("Sapphire Ring");
  });

  it("caps the number of stat filters", () => {
    // Names must not contain digits: normalizeStatText would turn them into placeholders.
    const letters = "ABCDEFGHIJ".split("");
    const many = buildStatIndex(
      letters.map((l) => ({ id: `explicit.stat_${l}`, text: `# to Stat ${l}`, type: "explicit" })),
    );
    const item = parseItemText(`Item Class: Rings
Rarity: Rare
Test Ring
Sapphire Ring
--------
Item Level: 70
--------
${letters.map((l, i) => `+${i + 1} to Stat ${l}`).join("\n")}
`);
    const plan = buildQuery(item, many, { maxStats: 4 });
    expect(plan.used).toHaveLength(4);
    expect(plan.skipped.filter((s) => s.reason === "over-limit")).toHaveLength(6);
  });
});

describe("property filters", () => {
  it("asks for an uncorrupted item and a level cap on a rare", () => {
    const item = parseItemText(RARE_RING);
    const props = propertyFilters(item);
    const keys = props.map((p) => p.key);
    // The fixture is corrupted, so the corruption filter must not be there.
    expect(keys).toEqual(["level"]);
    expect(props[0]?.filter).toEqual({ req_filters: { filters: { lvl: { max: 45 } } } });
  });

  it("keeps quality only when it is above the default craft", () => {
    const base = parseItemText(RARE_RING);
    expect(propertyFilters({ ...base, quality: 20 }).some((p) => p.key === "quality")).toBe(false);
    expect(propertyFilters({ ...base, quality: 21 })).toContainEqual({
      key: "quality",
      label: "quality 21",
      filter: { type_filters: { filters: { quality: { min: 21 } } } },
    });
  });

  it("drops a property the user switched off, and writes the rest into the body", () => {
    const item = { ...parseItemText(RARE_RING), corrupted: false, quality: 22 };
    const plan = buildQuery(item, buildStatIndex(STATS), { ignoreProps: ["corrupted"] });
    // Every applicable row is still listed, so the UI can switch it back on.
    expect(plan.properties.map((p) => p.key)).toEqual(["quality", "level", "corrupted"]);
    expect(plan.query.query.filters).toEqual({
      type_filters: { filters: { quality: { min: 22 } } },
      req_filters: { filters: { lvl: { max: 45 } } },
    });
    // No corruption option at all, rather than an option set to true.
    expect(JSON.stringify(plan.query.query.filters)).not.toContain("corrupted");
  });

  it("leaves filters out entirely when nothing applies", () => {
    const item = { ...parseItemText(ADVANCED_UNIQUE), corrupted: false, quality: 22 };
    const plan = buildQuery(item, buildStatIndex(STATS), {
      ignoreProps: ["quality", "level", "corrupted"],
    });
    // The unique has no level requirement, so only its other two rows exist.
    expect(plan.properties.map((p) => p.key)).toEqual(["quality", "corrupted"]);
    // Absent, not an empty object: the API is not documented to accept `{}` for a group.
    expect(plan.query.query.filters).toBeUndefined();
  });
});

describe("tiers", () => {
  it("reads the tier from an advanced-copy header, display only", () => {
    const item = parseItemText(`Item Class: Body Armours
Rarity: Rare
Doom Veil
Advanced Vest
--------
{ Prefix Modifier "Vaporous" (Tier: 3) — Defences }
+143(124-151) to Evasion Rating
{ Suffix Modifier "of the Cloud" (Tier: 1) — Defences }
56(50-70)% increased Energy Shield
`);
    expect(item.modLines.map((mod) => mod.tier)).toEqual([3, 1]);
    expect(item.modLines[0]?.bounds).toEqual({ min: 124, max: 151 });
    const plan = buildQuery(item, buildStatIndex(STATS));
    expect(plan.candidates.map((candidate) => candidate.tier)).toEqual([3, 1]);
    // Display only: the tier is nowhere in the sent body.
    expect(JSON.stringify(plan.query)).not.toContain("tier");
  });
});

describe("relaxation and pseudo filters", () => {
  const index = buildStatIndex([
    { id: "explicit.stat_fire", text: "#% to Fire Resistance", type: "explicit" },
    { id: "explicit.stat_cold", text: "#% to Cold Resistance", type: "explicit" },
    { id: "explicit.stat_light", text: "#% to Lightning Resistance", type: "explicit" },
    { id: "explicit.stat_str", text: "# to Strength", type: "explicit" },
    { id: "explicit.stat_dex", text: "# to Dexterity", type: "explicit" },
  ]);

  const ITEM = parseItemText(`Item Class: Rings
Rarity: Rare
Doom Coil
Sapphire Ring
--------
Item Level: 68
--------
+40% to Fire Resistance
+40% to Cold Resistance
+40% to Lightning Resistance
+20 to Strength
+20 to Dexterity
`);

  it("offers the same search with one mod optional", () => {
    const plan = buildQuery(ITEM, index);
    expect(plan.query.query.stats[0]?.type).toBe("and");
    expect(plan.relaxed?.query.stats[0]).toMatchObject({ type: "count", value: { min: 4 } });
    expect(plan.relaxed?.query.stats[0]?.filters).toHaveLength(5);
    // The base is the item's identity, a relaxed search is still about this item.
    expect(plan.relaxed?.query.type).toBe("Sapphire Ring");
  });

  it("offers no relaxed query for a single mod", () => {
    const one = parseItemText(`Item Class: Rings
Rarity: Rare
Doom Coil
Sapphire Ring
--------
Item Level: 68
--------
+40% to Fire Resistance
`);
    expect(buildQuery(one, index).relaxed).toBeUndefined();
  });

  it("sums the resistance lines into one pseudo filter", () => {
    const plan = buildQuery(ITEM, index, { pseudo: true });
    // The floors, not the rolls: 3 x 40 x 0.9.
    expect(plan.pseudo?.min).toBe(108);
    expect(plan.pseudo?.replaced).toHaveLength(3);
    expect(plan.query.query.stats[0]?.filters.map((filter) => filter.id)).toEqual([
      "explicit.stat_str",
      "explicit.stat_dex",
      "pseudo.pseudo_total_elemental_resistance",
    ]);
  });

  it("leaves a single line alone", () => {
    const one = parseItemText(`Item Class: Rings
Rarity: Rare
Doom Coil
Sapphire Ring
--------
Item Level: 68
--------
+40% to Fire Resistance
`);
    const plan = buildQuery(one, index, { pseudo: true });
    expect(plan.pseudo).toBeUndefined();
    expect(plan.query.query.stats[0]?.filters).toHaveLength(1);
  });
});

describe("type preference", () => {
  it("matches a rune line against the payload entry that calls itself augment", () => {
    // The live payload's rune group holds entries whose own `type` is `augment`.
    const index = buildStatIndex([
      { id: "explicit.stat_mana", text: "Bonded: # to maximum Mana", type: "explicit" },
      { id: "rune.stat_mana", text: "Bonded: # to maximum Mana", type: "augment" },
    ]);
    expect(matchStat(index, "Bonded: 40 to maximum Mana", "rune")?.stat.id).toBe("rune.stat_mana");
  });
});
