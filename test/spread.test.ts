import { describe, expect, it } from "vite-plus/test";
import type { Listing } from "../src/core/trade";
import { priceSpread } from "../src/lib/trade";

function priced(id: string, amount: number | undefined, currency = "exalted"): Listing {
  return {
    id,
    ...(amount === undefined ? {} : { price: { amount, currency } }),
    itemName: id,
    baseType: "Sapphire Ring",
    corrupted: false,
    stash: {},
    itemText: "",
    rarity: "rare",
    mods: [],
    properties: [],
    sockets: [],
    requirements: [],
    identified: true,
  };
}

describe("priceSpread", () => {
  it("takes the nearest listing to each rank, so no number is invented", () => {
    // Ten prices: ranks are 1, 5 and 9 of the sorted list.
    const listings = [3, 5, 7, 9, 11, 13, 15, 17, 19, 21].map((amount) =>
      priced(String(amount), amount),
    );
    expect(priceSpread(listings)).toEqual({
      p10: 3,
      median: 11,
      p90: 19,
      currency: "exalted",
      mixed: false,
      count: 10,
    });
  });

  it("ignores unpriced listings instead of counting them as zero", () => {
    const unpriced = priced("free", undefined);
    const spread = priceSpread([priced("a", 4), unpriced, priced("b", 8)]);
    expect(spread?.p10).toBe(4);
    // Nearest rank, so an even count takes the lower of the two middles.
    expect(spread?.median).toBe(4);
    expect(spread?.count).toBe(2);
  });

  it("flags a page in two currencies rather than adding them up", () => {
    const spread = priceSpread([priced("ex", 400, "exalted"), priced("div", 1, "divine")]);
    expect(spread?.mixed).toBe(true);
    expect(spread?.currency).toBe("exalted");
  });

  it("has nothing to say for one listing, or none", () => {
    expect(priceSpread([])).toBeUndefined();
    expect(priceSpread([priced("one", 3)])).toBeUndefined();
    expect(priceSpread([priced("one", undefined)])).toBeUndefined();
  });
});
