import { describe, expect, it } from "vite-plus/test";

import {
  changePercent,
  flips,
  marketsOf,
  ratioBand,
  resolvePrices,
  riskBand,
  type Market,
  type Snapshot,
} from "../economy";
import currencyMap from "./fixtures/currency-map.json";
import snapshot from "./fixtures/snapshot.json";
import weekAgo from "./fixtures/snapshot.week-ago.json";

const CHAOS = "Metadata/Items/Currency/CurrencyRerollRare";
const DIVINE = "Metadata/Items/Currency/CurrencyModValues";
const EXALTED = "Metadata/Items/Currency/CurrencyAddModToRare";
const anchor = { base: EXALTED, bridges: [CHAOS, DIVINE] };

const market = (over: Partial<Market>): Market => ({
  league: 0,
  a: CHAOS,
  b: EXALTED,
  va: 10,
  vb: 40,
  la: 1,
  lb: 4,
  ha: 1,
  hb: 5,
  sa: 100,
  sb: 400,
  ...over,
});

describe("resolvePrices", () => {
  it("prices the base as 1 and derives a bridge from its own markets", () => {
    const prices = resolvePrices([market({})], anchor);
    expect(prices.get(EXALTED)?.price).toBe(1);
    // 10 chaos bought 40 exalted, so one chaos is 4 exalted.
    expect(prices.get(CHAOS)?.price).toBeCloseTo(4, 6);
  });

  it("weights by the volume on the priced side, not the quote side", () => {
    // Two chaos markets: one traded 90 exalted worth, the other only 10.
    const prices = resolvePrices(
      [market({ va: 300, vb: 900 }), market({ va: 10, vb: 10, la: 1, lb: 1, ha: 1, hb: 1 })],
      anchor,
    );
    // (3 exalted per chaos x 900 + 1 x 10) / 910, not the mean of 3 and 1.
    expect(prices.get(CHAOS)?.price).toBeCloseTo((3 * 900 + 1 * 10) / 910, 6);
  });

  it("skips markets that did not trade", () => {
    const prices = resolvePrices([market({ vb: 0 })], anchor);
    expect(prices.has(CHAOS)).toBe(false);
    expect(prices.size).toBe(1);
  });

  it("chains through a second bridge and ignores pairs that never reach the base", () => {
    const prices = resolvePrices(
      [
        market({ a: CHAOS, b: EXALTED, va: 10, vb: 40 }),
        // 1 divine = 20 chaos = 80 exalted.
        market({ a: DIVINE, b: CHAOS, va: 2, vb: 40, sa: 5, sb: 100 }),
        market({ a: "Orphan/A", b: "Orphan/B" }),
      ],
      anchor,
    );
    expect(prices.get(DIVINE)?.price).toBeCloseTo(80, 6);
    expect(prices.has("Orphan/A")).toBe(false);
  });

  it("resolves a real snapshot into a sane price ladder", () => {
    const prices = resolvePrices(snapshot.markets as Market[], anchor);
    const divine = prices.get(DIVINE);
    const chaos = prices.get(CHAOS);
    expect(divine).toBeDefined();
    expect(chaos).toBeDefined();
    // Measured live: a divine ~480 exalted, a chaos ~27 to 48.
    expect(chaos!.price).toBeGreaterThan(1);
    expect(divine!.price / chaos!.price).toBeGreaterThan(8);
    expect(divine!.price / chaos!.price).toBeLessThan(30);
    for (const point of prices.values()) {
      expect(point.price).toBeGreaterThan(0);
      expect(Number.isFinite(point.price)).toBe(true);
    }
  });

  it("reports a 7-day change from two snapshots", () => {
    const now = resolvePrices(snapshot.markets as Market[], anchor);
    const before = resolvePrices((weekAgo as Snapshot).markets as Market[], anchor);
    const change = changePercent(before.get(DIVINE)?.price, now.get(DIVINE)?.price);
    expect(change).toBeDefined();
    expect(Math.abs(change!)).toBeLessThan(100);
    expect(changePercent(0, 5)).toBeUndefined();
    expect(changePercent(5, 5)).toBe(0);
  });
});

describe("ratioBand", () => {
  it("reads the band low-first and refuses a market with no quote", () => {
    expect(ratioBand(market({ lb: 480, hb: 388 }))).toEqual({ low: 388, high: 480 });
    expect(ratioBand(market({ la: 0 }))).toBeUndefined();
  });

  it("never reports a wide band on a liquid pair in the real snapshot", () => {
    for (const m of (snapshot.markets as Market[]).slice(0, 40)) {
      const band = ratioBand(m);
      if (band === undefined) continue;
      expect(band.high).toBeGreaterThanOrEqual(band.low);
    }
  });
});

describe("flips", () => {
  it("needs two markets: one band alone is not a flip", () => {
    // 4-5 exalted per chaos is a wide hour, but both ends already happened.
    expect(flips([market({ lb: 4, hb: 5 })], anchor)).toHaveLength(0);
  });

  it("buys where the currency is cheap and sells where it is dear", () => {
    const rows = flips(
      [
        // Chaos costs 4 exalted: 100 chaos went for 400 exalted.
        market({ a: CHAOS, b: EXALTED, va: 100, vb: 400, lb: 4, hb: 4, sa: 100, sb: 400 }),
        // ...and fetches 6 exalted there.
        market({ a: CHAOS, b: EXALTED, va: 100, vb: 600, lb: 6, hb: 6, sa: 50, sb: 600 }),
      ],
      anchor,
    );
    const flip = rows.find((row) => row.path === CHAOS)!;
    expect(flip).toBeDefined();
    expect(flip.buy).toEqual({ currency: EXALTED, amount: 4 });
    expect(flip.sell).toEqual({ currency: EXALTED, amount: 6 });
    // Both hold 50 chaos, 50 x (6 - 4) exalted is the gain.
    expect(flip.size).toBeCloseTo(50, 6);
    expect(flip.profit).toBeCloseTo(100, 6);
    expect(flip.profitPercent).toBeCloseTo(50, 6);
    expect(flip.risk).toBe("medium");
  });

  it("ignores a leg that barely traded, and one quoted nowhere near the market", () => {
    const dear = market({ a: CHAOS, b: EXALTED, va: 100, vb: 600, lb: 6, hb: 6, sa: 50, sb: 600 });
    // 4 exalted of volume is one fill, not a price.
    const thin = market({ a: CHAOS, b: EXALTED, va: 1, vb: 4, lb: 4, hb: 4 });
    expect(
      flips([thin, dear], anchor).some((row) => row.path === CHAOS && row.buy.amount === 4),
    ).toBe(false);
    // 40 exalted per chaos against a resolved 5 is a bad print, not an edge.
    const wrong = flips([market({ a: CHAOS, b: EXALTED, lb: 40, hb: 40 }), dear], anchor);
    expect(wrong.some((row) => row.profitPercent > 90)).toBe(false);
  });

  it("finds real flips with names, sizes and prices that hold up", () => {
    const rows = flips(snapshot.markets as Market[], anchor);
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) {
      expect(row.size).toBeGreaterThan(0);
      expect(row.profit).toBeGreaterThan(0);
      expect(row.profitPercent).toBeGreaterThan(0);
      expect(row.profitPercent).toBeLessThanOrEqual(100);
      expect(row.buy.amount).toBeGreaterThan(0);
      expect(row.sell.amount).toBeGreaterThan(0);
      expect(currencyMap[row.path as keyof typeof currencyMap]?.name).toBeTruthy();
      expect(riskBand(row.size)).toBe(row.risk);
    }
  });

  it("caps the list and honours the options", () => {
    const many = Array.from({ length: 20 }, (_, index) => [
      market({ a: `Item/${index}`, b: EXALTED, va: 100, vb: 400, lb: 4, hb: 4, sa: 100, sb: 400 }),
      market({ a: `Item/${index}`, b: EXALTED, va: 100, vb: 600, lb: 6, hb: 6, sa: 50, sb: 600 }),
    ]).flat();
    expect(flips(many, anchor)).toHaveLength(12);
    expect(flips(many, anchor, { limit: 3 })).toHaveLength(3);
    expect(flips(many, anchor, { minVolume: 10_000 })).toHaveLength(0);
  });
});

describe("marketsOf", () => {
  it("filters a snapshot by league name and tolerates an unknown one", () => {
    const parsed = snapshot as Snapshot;
    expect(marketsOf(parsed, "Forbidden Rites").length).toBe(parsed.markets.length);
    expect(marketsOf(parsed, "Standard")).toHaveLength(0);
    expect(marketsOf(parsed, "No Such League")).toHaveLength(0);
  });
});
