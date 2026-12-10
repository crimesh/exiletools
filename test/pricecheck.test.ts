import { describe, expect, it, vi } from "vite-plus/test";
import {
  buildBaseIndex,
  buildStatIndex,
  parseItemText,
  type BaseIndex,
  type Listing,
  type QueryPlan,
  type StatIndex,
} from "../src/core/trade";
import { filterModLines, moreListings, planQuery, priceCheck } from "../src/lib/trade";

const INDEX: StatIndex = buildStatIndex([
  { id: "explicit.stat_life", text: "# to maximum Life", type: "explicit" },
  { id: "explicit.stat_phys", text: "Adds # to # Physical Damage to Attacks", type: "explicit" },
]);

const BASES: BaseIndex = buildBaseIndex([
  { type: "Sapphire Ring" },
  { type: "Volatile Wand" },
  { type: "Wrapped Sandals" },
  {
    type: "Wanderlust",
    name: "Wanderlust",
    text: "Wanderlust Wrapped Sandals",
    flags: { unique: true },
  },
  { type: "Ultimate Life Flask" },
]);

const BARE = `Enezun's Charge
Volatile Wand
Wand
Item Level: 75
Requires: Level 16, 31 Int
83% increased Spell Damage
`;

const ITEM = `Item Class: Rings
Rarity: Rare
Doom Coil
Sapphire Ring
--------
Item Level: 68
--------
+80 to maximum Life
Adds 4 to 9 Physical Damage to Attacks
`;

const LISTING: Listing = {
  id: "one",
  price: { amount: 3, currency: "exalted" },
  itemName: "Doom Coil",
  baseType: "Sapphire Ring",
  corrupted: false,
  stash: {},
  itemText: "Rarity: Rare\nDoom Coil\nSapphire Ring\n--------\n+80 to maximum Life\n",
  rarity: "rare",
  mods: [{ text: "+80 to maximum Life", type: "explicit" }],
  properties: [],
  sockets: [],
  requirements: [],
  identified: true,
};

function fakeClient(
  overrides: Partial<{
    index: StatIndex;
    bases: BaseIndex;
    result: string[];
    listings: Listing[];
  }> = {},
) {
  return {
    statIndex: vi.fn(async () => overrides.index ?? INDEX),
    baseIndex: vi.fn(async () => overrides.bases ?? BASES),
    search: vi.fn(async (_league: string, _query: QueryPlan["query"]) => ({
      id: "q1",
      result: overrides.result ?? ["one"],
      total: 1,
    })),
    fetch: vi.fn(
      async (_ids: readonly string[], _queryId: string) => overrides.listings ?? [LISTING],
    ),
  };
}

describe("priceCheck", () => {
  it("parses the item, searches and returns listings", async () => {
    const trade = fakeClient();
    const result = await priceCheck(ITEM, "Standard", trade);

    expect(result.item.baseType).toBe("Sapphire Ring");
    expect(result.total).toBe(1);
    expect(result.listings).toHaveLength(1);

    expect(trade.search.mock.calls[0]?.[0]).toBe("Standard");
    const query = trade.search.mock.calls[0]?.[1] as { query: Record<string, unknown> };
    expect(query.query["type"]).toBe("Sapphire Ring");
    // The name of a rare is not a filter. Only uniques are searched by name.
    expect(query.query["name"]).toBeUndefined();
  });

  it("rejects clipboard text that is not an item, before any request", async () => {
    const trade = fakeClient();
    await expect(priceCheck("just some text", "Standard", trade)).rejects.toThrow(/not an item/i);
    expect(trade.statIndex).not.toHaveBeenCalled();
    expect(trade.search).not.toHaveBeenCalled();
  });

  it("passes the mod switches through to the query", async () => {
    // The overlay re-searches once filters move, so a dropped mod must reach the query body
    // and a swapped stat must replace the one it came from.
    const trade = fakeClient();
    const result = await priceCheck(ITEM, "Standard", trade, {
      ignore: ["+80 to maximum Life"],
      pick: { "Adds 4 to 9 Physical Damage to Attacks": 1 },
    });
    const filters = (result.plan.query.query.stats[0]?.filters ?? []).map((f) => f.id);
    expect(filters).not.toContain("explicit.stat_life");
    expect(filters).toContain("explicit.stat_phys");
    const query = trade.search.mock.calls[0]?.[1] as {
      query: { stats: Array<{ filters: Array<{ id: string }> }> };
    };
    expect(query.query.stats[0]?.filters.map((f) => f.id)).not.toContain("explicit.stat_life");
  });

  it("builds the query offline, so a window can show its mods first", () => {
    const { item, plan } = planQuery(parseItemText(ITEM), INDEX, {
      ignore: ["+80 to maximum Life"],
    });
    expect(item.baseType).toBe("Sapphire Ring");
    expect(plan.candidates.map((candidate) => candidate.line)).toContain(
      "Adds 4 to 9 Physical Damage to Attacks",
    );
    const filters = (plan.query.query.stats[0]?.filters ?? []).map((filter) => filter.id);
    expect(filters).not.toContain("explicit.stat_life");
  });

  it("applies the filter once, so a caller that filters does not see it twice", () => {
    const uniques = (item: ReturnType<typeof parseItemText>) => ({ ...item, baseType: "" });
    const { item } = planQuery(parseItemText(ITEM), INDEX, { filter: uniques });
    expect(item.baseType).toBe("");
  });

  it("asks for at most one fetch page of ids", async () => {
    const ids = Array.from({ length: 25 }, (_, i) => `id${i}`);
    const trade = fakeClient({ result: ids });
    await priceCheck(ITEM, "Standard", trade);
    const [sentIds] = trade.fetch.mock.calls[0] as unknown as [string[]];
    expect(sentIds).toHaveLength(10);
  });
});

describe("filterModLines", () => {
  it("drops a type whose toggle is off, keeping untagged lines explicit", () => {
    const item = parseItemText(`Item Class: Rings
Rarity: Rare
Doom Coil
Sapphire Ring
--------
Item Level: 68
--------
+80 to maximum Life
+30 to maximum Mana (implicit)
`);
    const filtered = filterModLines(item, { preselectExplicit: false });
    // The untagged line is an explicit mod, so it follows the explicit toggle. The text keeps
    // no tag: the parser strips it and records the type separately.
    expect(filtered.modLines.map((line) => line.text)).toEqual(["+30 to maximum Mana"]);
  });

  it("clears the base type when the base toggle is off", () => {
    const item = parseItemText(ITEM);
    expect(filterModLines(item, { preselectBase: false }).baseType).toBe("");
    expect(filterModLines(item, {}).baseType).toBe("Sapphire Ring");
  });

  it("keeps types that have no toggle rather than silently changing the search", () => {
    const item = parseItemText(`Item Class: Rings
Rarity: Rare
Doom Coil
Sapphire Ring
--------
Item Level: 68
--------
+80 to maximum Life (fractured)
`);
    expect(filterModLines(item, { preselectExplicit: false }).modLines).toHaveLength(1);
  });
});

describe("bare paste", () => {
  it("prices item text with no Item Class line and no separators", async () => {
    const result = await priceCheck(BARE, "Standard", fakeClient());
    expect(result.item.name).toBe("Enezun's Charge");
    expect(result.item.baseType).toBe("Volatile Wand");
    // The type line is the search's type filter, so a Wand is searched as a Wand.
    expect(result.plan.query.query.type).toBe("Volatile Wand");
    // No rarity line means no unique-name filter, which is the safe direction.
    expect(result.plan.query.query.name).toBeUndefined();
  });
});

describe("relaxation", () => {
  it("searches again with one mod optional when nothing is found", async () => {
    const trade = {
      ...fakeClient(),
      search: vi.fn(async () => ({ id: "q", result: [] as string[], total: 0 })),
    };
    const result = await priceCheck(ITEM, "Standard", trade);
    expect(trade.search).toHaveBeenCalledTimes(2);
    expect(result.relaxed).toBe(true);
  });

  it("does not relax when the exact query found something", async () => {
    const trade = fakeClient();
    const result = await priceCheck(ITEM, "Standard", trade);
    expect(trade.search).toHaveBeenCalledTimes(1);
    expect(result.relaxed).toBe(false);
  });
});

describe("base index failure", () => {
  it("still searches the pasted base when the items payload is unreachable", async () => {
    const trade = {
      ...fakeClient(),
      baseIndex: vi.fn(async () => Promise.reject(new Error("HTTP 500"))),
    };
    const result = await priceCheck(ITEM, "Standard", trade);
    expect(result.total).toBe(1);
    expect(result.plan.query.query.type).toBe("Sapphire Ring");
  });
});

describe("cheapestFirst", () => {
  // Unpriced is a missing `price`, not `price: undefined`: exactOptionalPropertyTypes keeps them
  // distinct and the sort has to see the key absent.
  const priced = (id: string, amount: number | undefined): Listing => {
    const { price: _priced, ...unpriced } = LISTING;
    return {
      ...unpriced,
      id,
      ...(amount === undefined ? {} : { price: { amount, currency: "exalted" } }),
    };
  };

  it("orders by price, not by the order the fetch returned", async () => {
    const listings = [priced("a", 9), priced("b", 2), priced("c", 40)];
    const trade = fakeClient({ listings });
    const result = await priceCheck(ITEM, "Standard", trade);
    expect(result.listings.map((listing) => listing.id)).toEqual(["b", "a", "c"]);
  });

  it("sorts an unpriced listing last, never first", async () => {
    const listings = [priced("free", undefined), priced("b", 3)];
    const trade = fakeClient({ listings });
    const result = await priceCheck(ITEM, "Standard", trade);
    expect(result.listings.map((listing) => listing.id)).toEqual(["b", "free"]);
  });
});

describe("moreListings", () => {
  it("asks for the next page of ids, not the whole result list", async () => {
    const ids = Array.from({ length: 25 }, (_, i) => `id${i}`);
    const trade = { fetch: vi.fn(async () => [LISTING]) };
    await moreListings(ids, "q1", 10, trade);
    expect(trade.fetch).toHaveBeenCalledWith(ids.slice(10, 20), "q1");
  });

  it("keeps the rows cheapest first, so the spread stays ordered", async () => {
    const trade = {
      fetch: vi.fn(async () => [
        { ...LISTING, id: "b", price: { amount: 9, currency: "exalted" } },
        { ...LISTING, id: "a", price: { amount: 4, currency: "exalted" } },
      ]),
    };
    const rows = await moreListings(["a", "b"], "q1", 0, trade);
    expect(rows.map((row) => row.id)).toEqual(["a", "b"]);
  });
});
