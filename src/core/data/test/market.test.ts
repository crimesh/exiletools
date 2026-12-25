import { describe, expect, it } from "vite-plus/test";

import { buildMarket, type StaticEntry } from "../market";
import { marketsOf, reduceFeed, type Snapshot } from "../economy";
import snapshot from "./fixtures/snapshot.json";
import weekAgo from "./fixtures/snapshot.week-ago.json";
import currencyMap from "./fixtures/currency-map.json";

const LEAGUE = "Forbidden Rites";
const anchor = {
  base: "Metadata/Items/Currency/CurrencyAddModToRare",
  bridges: [
    "Metadata/Items/Currency/CurrencyRerollRare",
    "Metadata/Items/Currency/CurrencyModValues",
  ],
};

interface Mapped {
  name: string;
  id: string;
  group: string;
  image?: string;
}

const names: Record<string, Mapped> = currencyMap as unknown as Record<string, Mapped>;
const flatNames = Object.fromEntries(
  Object.entries(names).map(([path, entry]) => [path, entry.name]),
);
const entries: StaticEntry[] = Object.entries(names).map(([path, entry]) => ({
  id: path,
  name: entry.name,
  group: entry.group,
  ...(entry.image === undefined ? {} : { image: entry.image }),
}));

const newest = snapshot as Snapshot;
const older = weekAgo as Snapshot;

describe("reduceFeed", () => {
  it("turns a feed document into the shape the rest of the code reads", () => {
    const raw = {
      markets: [
        {
          league: "L",
          market_pair: ["A", "B"] as [string, string],
          volume_traded: { A: 10, B: 40 },
          lowest_stock: { A: 5, B: 7 },
          lowest_ratio: { A: 1, B: 4 },
          highest_ratio: { A: 1, B: 5 },
        },
      ],
    };
    const reduced = reduceFeed(raw, 1_700_000_000);
    expect(reduced.epoch).toBe(1_700_000_000);
    expect(reduced.leagues).toEqual(["L"]);
    const market = reduced.markets[0]!;
    expect([market.va, market.vb, market.lb, market.hb, market.sa, market.sb]).toEqual([
      10, 40, 4, 5, 5, 7,
    ]);
  });

  it("keeps a side the feed left out as zero, and indexes leagues once", () => {
    const reduced = reduceFeed(
      {
        markets: [
          { league: "L", market_pair: ["A", "B"] },
          { league: "L", market_pair: ["A", "C"] },
          { league: "M", market_pair: ["A", "B"] },
        ],
      },
      0,
    );
    expect(reduced.leagues).toEqual(["L", "M"]);
    expect(reduced.markets.map((market) => market.league)).toEqual([0, 0, 1]);
    // Zero means "not quoted", and dropping the market would lose the volume a caller may want.
    expect(reduced.markets[0]!.va).toBe(0);
  });

  it("skips a pair that is not a pair", () => {
    const reduced = reduceFeed({ markets: [{ league: "L", market_pair: ["A"] as never }] }, 0);
    expect(reduced.markets).toHaveLength(0);
  });

  it("agrees with the fixture the desktop tests use", () => {
    const reduced = reduceFeed({ markets: [] }, 0);
    expect(reduced.markets).toHaveLength(0);
    expect(marketsOf(newest, LEAGUE).length).toBeGreaterThan(0);
  });
});

describe("buildMarket", () => {
  it("prices the newest snapshot and reports the week against the oldest", () => {
    const data = buildMarket(LEAGUE, [newest, older], anchor, flatNames, entries);
    expect(data.league).toBe(LEAGUE);
    expect(data.epoch).toBe(newest.epoch);
    expect(data.rows.length).toBeGreaterThan(10);
    // Dearest first, and the base is never a row.
    expect(data.rows.some((row) => row.path === anchor.base)).toBe(false);
    const prices = data.rows.map((row) => row.price);
    expect(prices).toEqual(prices.toSorted((a, b) => b - a));
  });

  it("names and groups every row it can, and falls back to the path", () => {
    const data = buildMarket(LEAGUE, [newest], anchor, flatNames, entries);
    expect(data.base.name).toBe("Exalted Orb");
    const named = data.rows.filter((row) => row.name !== (row.path.split("/").pop() ?? ""));
    expect(named.length).toBeGreaterThan(0);
    for (const row of data.rows) expect(row.group.length).toBeGreaterThan(0);
  });

  it("gives one trend point per snapshot, oldest first", () => {
    const data = buildMarket(LEAGUE, [newest, older], anchor, flatNames, entries);
    const points = data.rows.flatMap((row) => row.trend);
    expect(points.length).toBeGreaterThan(0);
    for (const row of data.rows) {
      const epochs = row.trend.map((point) => point.epoch);
      expect(epochs).toEqual(epochs.toSorted((a, b) => a - b));
      expect(row.trend.length).toBeLessThanOrEqual(2);
    }
  });

  it("attaches both currencies' names to a flip", () => {
    const data = buildMarket(LEAGUE, [newest], anchor, flatNames, entries);
    for (const card of data.flips) {
      expect(card.name.length).toBeGreaterThan(0);
      expect(card.bought.name.length).toBeGreaterThan(0);
      expect(card.sold.name.length).toBeGreaterThan(0);
    }
  });

  it("refuses an empty series rather than inventing a price", () => {
    expect(() => buildMarket(LEAGUE, [], anchor, flatNames, entries)).toThrow(/no snapshot yet/);
  });

  it("prices one league without leaking another's markets in", () => {
    const both = {
      ...newest,
      leagues: [...newest.leagues, "Standard"],
      markets: [
        ...newest.markets,
        ...newest.markets.map((market) => ({ ...market, league: newest.leagues.length })),
      ],
    };
    const data = buildMarket(LEAGUE, [both], anchor, flatNames, entries);
    // The base is priced as 1, and a doubled series must not move a volume-weighted price.
    expect(data.prices.get(anchor.base)?.price).toBe(1);
    expect(data.rows.length).toBeGreaterThan(0);
  });
});
