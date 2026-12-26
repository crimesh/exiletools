import { describe, expect, it } from "vite-plus/test";
import { convertedPrice, type MarketData } from "../src/lib/market";

/** Exalted is the base, so every rate below is "exalted per unit". */
function market(prices: Record<string, number>): MarketData {
  return {
    league: "L",
    epoch: 0,
    volume: 0,
    stock: 0,
    prices: new Map(
      Object.entries(prices).map(([path, price]) => [path, { price, volume: 1, stock: 1 }]),
    ),
    rows: [],
    flips: [],
    groups: [],
    base: { path: "Metadata/Items/Currency/CurrencyAddModToRare", name: "Exalted Orb" },
    divine: 180,
  };
}

const PATHS = {
  chaos: "Metadata/Items/Currency/CurrencyRerollRare",
  exalted: "Metadata/Items/Currency/CurrencyAddModToRare",
  divine: "Metadata/Items/Currency/CurrencyModValues",
  vaal: "Metadata/Items/Currency/CurrencyCorrupt",
  annul: "Metadata/Items/Currency/CurrencyRemoveMod",
  mirror: "Metadata/Items/Currency/CurrencyDuplicate",
} as const;

const priced = market({
  [PATHS.divine]: 180.09,
  [PATHS.chaos]: 70,
  [PATHS.exalted]: 1,
  [PATHS.vaal]: 9.171,
  [PATHS.annul]: 55.686,
  [PATHS.mirror]: 3_600_000,
});

describe("convertedPrice", () => {
  it("reads a small listing in exalted", () => {
    const converted = convertedPrice(priced, { amount: 2, currency: "vaal" });
    expect(converted?.unit).toBe("ex");
    expect(converted?.amount).toBeCloseTo(2 * 9.171264182920593);
  });

  it("reads a listing worth more than a divine in divine", () => {
    // 5 annul is 278 exalted, past the 180.09 mark.
    const converted = convertedPrice(priced, { amount: 5, currency: "annul" });
    expect(converted?.unit).toBe("div");
    expect(converted?.amount).toBeCloseTo((5 * 55.68580979964705) / 180.09027850098622);
  });

  it("reads one divine in exalted, where the round number hides the price", () => {
    const converted = convertedPrice(priced, { amount: 1, currency: "divine" });
    expect(converted?.unit).toBe("ex");
    expect(converted?.amount).toBeCloseTo(180.09027850098622);
  });

  it("says nothing for a divine listing over the mark, which already reads as one", () => {
    expect(convertedPrice(priced, { amount: 2, currency: "divine" })).toBeUndefined();
    expect(convertedPrice(priced, { amount: 1.2, currency: "divine" })).toBeUndefined();
  });

  it("switches a chaos listing to divine once it passes the mark", () => {
    // 2 chaos is 140 exalted, under a divine. 4 chaos is 280, past it.
    expect(convertedPrice(priced, { amount: 2, currency: "chaos" })).toEqual({
      amount: 140,
      unit: "ex",
    });
    expect(convertedPrice(priced, { amount: 4, currency: "chaos" })?.unit).toBe("div");
  });

  it("ranks the listing the site shows first as dearer than the one behind it", () => {
    // The site sorts on the raw amount, so 2 vaal comes before 5 annul because 2 < 5. In reality
    // the annul listing costs forty times as much, which is the trade the site hides.
    expect(2).toBeLessThan(5);
    const twoVaal = convertedPrice(priced, { amount: 2, currency: "vaal" });
    const fiveAnnul = convertedPrice(priced, { amount: 5, currency: "annul" });
    expect(twoVaal?.unit).toBe("ex");
    expect(fiveAnnul?.unit).toBe("div");
    expect(twoVaal!.amount).toBeLessThan(fiveAnnul!.amount * 180.09);
  });

  it("says nothing for the unit it converts to, or for a currency with no rate", () => {
    for (const currency of ["exalted", "rune"])
      expect(convertedPrice(priced, { amount: 1, currency })).toBeUndefined();
  });

  it("reads a mirror in divine, which is the only figure anyone quotes it in", () => {
    const converted = convertedPrice(priced, { amount: 1, currency: "mirror" });
    expect(converted?.unit).toBe("div");
    expect(converted?.amount).toBeCloseTo(3_600_000 / 180.09);
  });

  it("has no answer when the snapshot has not priced the currency", () => {
    const thin = market({ [PATHS.chaos]: 70 });
    expect(convertedPrice(thin, { amount: 1, currency: "vaal" })).toBeUndefined();
  });

  it("falls back to exalted when the snapshot has no divine rate", () => {
    const noDivine = market({ [PATHS.chaos]: 70 });
    expect(convertedPrice(noDivine, { amount: 300, currency: "chaos" })).toEqual({
      amount: 21_000,
      unit: "ex",
    });
  });
});
