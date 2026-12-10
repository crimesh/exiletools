import { describe, expect, it } from "vite-plus/test";
import { flipMatches, type FlipCard } from "../src/lib/market";

function card(name: string, bought: string, sold: string): FlipCard {
  return {
    flip: {
      path: name,
      buy: { currency: bought, amount: 1 },
      sell: { currency: sold, amount: 2 },
      size: 10,
      profit: 10,
      profitPercent: 10,
      profitFloor: 5,
      risk: "medium",
    },
    name,
    bought: { name: bought },
    sold: { name: sold },
  };
}

const EXALT = card("Exalted Orb", "Chaos Orb", "Divine Orb");

describe("flipMatches", () => {
  it("matches the flipped currency and either leg", () => {
    expect(flipMatches(EXALT, "exalted")).toBe(true);
    expect(flipMatches(EXALT, "chaos")).toBe(true);
    expect(flipMatches(EXALT, "divine")).toBe(true);
  });

  it("is case-insensitive and ignores padding", () => {
    expect(flipMatches(EXALT, "  ExAlTeD ")).toBe(true);
    // A fragment of a multi-word name is enough.
    expect(flipMatches(EXALT, "exalt")).toBe(true);
  });

  it("shows everything for an empty query, nothing for an untouched currency", () => {
    expect(flipMatches(EXALT, "")).toBe(true);
    expect(flipMatches(EXALT, "   ")).toBe(true);
    expect(flipMatches(EXALT, "mirror of kalandra")).toBe(false);
  });
});
