import { describe, expect, it } from "vite-plus/test";
import { parseItemText } from "../src/core/trade";
import { currencyItem, currencyName, rowOf } from "../src/features/price-check/CurrencyPanel";
import type { MarketData } from "../src/lib/market";

const EXALT = `Item Class: Stackable Currency
Rarity: Currency
Exalted Orb
--------
Stack Size: 1/20
--------
Right click this item then left click another item in your inventory to apply it.`;

const DIVINE = `Item Class: Stackable Currency
Rarity: Currency
Divine Orb
--------
Stack Size: 12/10
--------`;

const BASE = "Metadata/Items/Currency/CurrencyAddModToRare";

function market(): MarketData {
  return {
    league: "Standard",
    epoch: 1_700_000_000,
    volume: 10_000,
    stock: 0,
    prices: new Map([
      [BASE, { price: 1, stock: 0, volume: 10_000 }],
      ["divine", { price: 465, stock: 0, volume: 900 }],
    ]),
    // The base is filtered out of the rows it is quoted in, which was the bug.
    rows: [
      {
        path: "divine",
        name: "Divine Orb",
        group: "Currency",
        price: 465,
        volume: 0,
        stock: 0,
        trend: [
          { epoch: 1, price: 400, volume: 0 },
          { epoch: 2, price: 465, volume: 0 },
        ],
      },
    ],
    flips: [],
    groups: [],
    base: { path: BASE, name: "Exalted Orb" },
    divine: 465,
  };
}

describe("currencyName", () => {
  it("reads the name off a currency paste", () => {
    expect(currencyName(EXALT)).toBe("Exalted Orb");
  });

  it("is nothing for gear, which has its own prices", () => {
    expect(currencyName("Item Class: Rings\nRarity: Rare\nDoom Coil\nSapphire Ring")).toBe(
      undefined,
    );
  });

  it("is nothing for prose that mentions a currency", () => {
    expect(currencyName("selling 3 Divine Orb, whisper me")).toBe(undefined);
  });
});

describe("rowOf", () => {
  it("finds the base currency, which the market rows leave out", () => {
    // Every price is quoted in this one, so it is priced at 1 and absent from `rows`.
    // A lookup that only reads `rows` reports it as never traded.
    const row = rowOf(market(), "exalted orb");
    expect(row?.price).toBe(1);
    expect(row?.name).toBe("Exalted Orb");
  });

  it("finds an ordinary currency by name, case aside", () => {
    expect(rowOf(market(), "divine orb")?.path).toBe("divine");
  });

  it("is nothing for a name the snapshot does not have", () => {
    expect(rowOf(market(), "Mirror of Kalandra")).toBe(undefined);
  });
});

describe("currencyItem", () => {
  it("parses the paste the panel needs, stack size included", () => {
    expect(currencyItem(DIVINE)?.properties["Stack Size"]).toBe("12/10");
  });

  it("is nothing for gear, which goes to the search", () => {
    expect(currencyItem("Item Class: Rings\nRarity: Rare\nDoom Coil\nSapphire Ring")).toBe(
      undefined,
    );
  });

  it("agrees with the parser, which names it the base type", () => {
    expect(parseItemText(EXALT).baseType).toBe(currencyName(EXALT));
  });
});
