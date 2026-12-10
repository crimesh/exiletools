import { describe, expect, it } from "vite-plus/test";
import { buildBaseIndex, parseItemsPayload, resolveBase } from "../bases";
import { buildStatIndex } from "../stats";
import { buildQuery } from "../query";
import { parseItemText } from "../parse";

/** Trimmed copy of GET /api/trade2/data/items, captured 2026-11-29. */
const PAYLOAD = {
  result: [
    {
      id: "armour",
      entries: [
        { type: "Wrapped Sandals" },
        { type: "Runemastered Wrapped Sandals" },
        {
          type: "Wrapped Sandals",
          text: "Wanderlust Wrapped Sandals",
          name: "Wanderlust",
          flags: { unique: true },
        },
        {
          type: "Runemastered Wrapped Sandals",
          text: "Wanderlust Runemastered Wrapped Sandals",
          name: "Wanderlust",
          flags: { unique: true },
        },
        { type: "Sapphire Ring" },
        { type: "Ultimate Life Flask" },
      ],
    },
    { id: "weapon", entries: [{ type: "Volatile Wand" }] },
  ],
};

const INDEX = buildBaseIndex(parseItemsPayload(PAYLOAD));

describe("buildBaseIndex", () => {
  it("flattens groups and keeps the longest base first", () => {
    expect(INDEX.bases[0]).toBe("Runemastered Wrapped Sandals");
    expect(INDEX.known.has("Sapphire Ring")).toBe(true);
    expect(INDEX.known.has("Wrapped Boots")).toBe(false);
  });

  it("files a unique under its canonical bases, plain base first", () => {
    expect(INDEX.uniques.get("Wanderlust")).toEqual([
      "Wrapped Sandals",
      "Runemastered Wrapped Sandals",
    ]);
  });

  it("ignores a group without entries", () => {
    expect(parseItemsPayload({ result: [{ type: "Gold Ring" }] })).toEqual([{ type: "Gold Ring" }]);
  });
});

describe("resolveBase", () => {
  it("replaces a unique base the API does not know", () => {
    const item = parseItemText(`Item Class: Boots
Rarity: Unique
Wanderlust
Wrapped Boots
--------
Item Level: 82
`);
    expect(resolveBase(item, INDEX)).toEqual({ name: "Wanderlust", type: "Wrapped Sandals" });
  });

  it("strips the affixes off a magic name line", () => {
    const item = parseItemText(`Item Class: Life Flasks
Rarity: Magic
Bubbling Ultimate Life Flask of the Drunkard
--------
Item Level: 82
`);
    expect(resolveBase(item, INDEX)).toEqual({ type: "Ultimate Life Flask" });
  });

  it("keeps a base the API knows, affix or not", () => {
    const item = parseItemText(`Item Class: Rings
Rarity: Rare
Doom Coil
Sapphire Ring
--------
Item Level: 68
`);
    expect(resolveBase(item, INDEX)).toEqual({ type: "Sapphire Ring" });
  });

  it("keeps a rare base verbatim even when the API does not list it", () => {
    const item = parseItemText(`Item Class: Boots
Rarity: Rare
Doom Tread
Cracked Slippers
--------
Item Level: 82
`);
    expect(resolveBase(item, INDEX)).toEqual({ type: "Cracked Slippers" });
  });

  it("sends nothing for a magic base it cannot place", () => {
    const item = parseItemText(`Item Class: Boots
Rarity: Magic
Smoking Sandals of Haste
--------
Item Level: 82
`);
    expect(resolveBase(item, INDEX)).toEqual({});
  });
});

describe("buildQuery with a base index", () => {
  const stats = buildStatIndex([
    { id: "explicit.stat_cold", text: "#% to Cold Resistance", type: "explicit" },
  ]);

  it("omits a type the API would reject rather than failing the search", () => {
    const item = parseItemText(`Item Class: Boots
Rarity: Magic
Smoking Sandals of Haste
--------
Item Level: 82
--------
+30% to Cold Resistance
`);
    const plan = buildQuery(item, stats, { bases: INDEX });
    expect(plan.query.query.type).toBeUndefined();
    expect(plan.query.query.stats).toHaveLength(1);
  });
});

describe("resolveBase without a rarity line", () => {
  it("treats a one-line paste as a magic name", () => {
    // Discord and the trade site drop the `Rarity:` header.
    const item = parseItemText("Bubbling Ultimate Life Flask of the Drunkard");
    expect(resolveBase(item, INDEX)).toEqual({ type: "Ultimate Life Flask" });
  });
});
