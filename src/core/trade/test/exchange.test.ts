import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vite-plus/test";
import { currencyPrice, parseExchange, quote, triangle } from "../exchange";

/** Recorded live from POST /api/trade2/exchange/poe2/Runes of Aldur on 2026-11-25. */
function fixture(name: string): unknown {
  return JSON.parse(
    readFileSync(fileURLToPath(new URL(`./fixtures/api/${name}`, import.meta.url)), "utf8"),
  );
}

const divineChaos = parseExchange(fixture("exchange.divine-chaos.json"));
const chaosDivine = parseExchange(fixture("exchange.chaos-divine.json"));

describe("parseExchange", () => {
  it("reads the object-keyed result and the pay/get direction", () => {
    expect(divineChaos).toHaveLength(1);
    const offer = divineChaos[0]!;
    // have:[divine] want:[chaos]: pay one divine, receive nine chaos.
    expect(offer.pay.currency).toBe("divine");
    expect(offer.pay.amount).toBe(1);
    expect(offer.get.currency).toBe("chaos");
    expect(offer.get.amount).toBe(9);
  });

  it("keeps the stock as the trade depth", () => {
    expect(divineChaos[0]!.get.stock).toBe(185);
  });

  it("does not treat an empty result as an error", () => {
    // divine to exalted legitimately returned 0 in the live league.
    expect(parseExchange(fixture("exchange.divine-exalted.json"))).toEqual([]);
    expect(parseExchange({ result: [] })).toEqual([]);
    expect(parseExchange(null)).toEqual([]);
    expect(parseExchange({})).toEqual([]);
  });

  it("skips offers with a missing or zero amount instead of producing NaN", () => {
    const offers = parseExchange({
      result: {
        a: {
          listing: {
            offers: [
              {
                exchange: { currency: "divine", amount: 0 },
                item: { currency: "chaos", amount: 9 },
              },
            ],
          },
        },
        b: {
          listing: {
            offers: [{ exchange: { currency: "divine" }, item: { currency: "chaos", amount: 9 } }],
          },
        },
        c: {
          listing: {
            offers: [
              {
                exchange: { currency: "divine", amount: 1 },
                item: { currency: "chaos", amount: 5, stock: 3 },
              },
            ],
          },
        },
      },
    });
    expect(offers).toHaveLength(1);
    expect(offers[0]!.get.amount).toBe(5);
  });
});

describe("quote", () => {
  it("reports the rate for the direction asked for", () => {
    const divineInChaos = quote(divineChaos, "divine", "chaos");
    expect(divineInChaos?.rate).toBe(9);
    expect(divineInChaos?.depth).toBe(185);
    // The reverse pair is a different price, and asking for it must not reuse this one.
    expect(quote(divineChaos, "chaos", "divine")).toBeUndefined();
    // chaos to divine answers in divines per chaos, the inverse of what the site shows.
    expect(quote(chaosDivine, "chaos", "divine")?.rate).toBeCloseTo(1 / 16, 10);
  });

  it("takes the median, not the best, when listings disagree", () => {
    const offers = [
      { pay: { currency: "divine", amount: 1 }, get: { currency: "chaos", amount: 1, stock: 1 } },
      { pay: { currency: "divine", amount: 1 }, get: { currency: "chaos", amount: 9, stock: 100 } },
      { pay: { currency: "divine", amount: 1 }, get: { currency: "chaos", amount: 20, stock: 5 } },
    ];
    const q = quote(offers, "divine", "chaos")!;
    expect(q.rate).toBe(9);
    expect(q.best).toBe(20);
    expect(q.listings).toBe(3);
  });

  it("handles a bulk offer where one divine buys several", () => {
    const q = quote(
      [
        {
          pay: { currency: "divine", amount: 2 },
          get: { currency: "chaos", amount: 30, stock: 40 },
        },
      ],
      "divine",
      "chaos",
    );
    expect(q?.rate).toBe(15);
  });
});

describe("currencyPrice", () => {
  const selling = [
    {
      pay: { currency: "divine", amount: 1 },
      get: { currency: "chaos", amount: 9, stock: 185 },
      indexed: "2026-11-25T21:05:20+00:00",
    },
  ];
  const buying = [
    {
      pay: { currency: "chaos", amount: 16 },
      get: { currency: "divine", amount: 1, stock: 344 },
      indexed: "2026-11-23T04:45:12+00:00",
    },
  ];

  it("normalises both directions to chaos per unit", () => {
    const price = currencyPrice("divine", selling, buying);
    // Selling a divine yields 9 chaos, buying one costs 16. Both in chaos, not reciprocal.
    expect(price.sellRate).toBe(9);
    expect(price.buyRate).toBe(16);
    expect(price.depth).toBe(344);
    expect(price.listings).toBe(2);
  });

  it("reports whichever side answered when the other is empty", () => {
    const price = currencyPrice("divine", selling, []);
    expect(price.sellRate).toBe(9);
    expect(price.buyRate).toBeUndefined();
  });

  it("keeps the newest timestamp across both directions", () => {
    expect(currencyPrice("divine", selling, buying).freshest).toBe("2026-11-25T21:05:20+00:00");
  });
});

describe("triangle", () => {
  it("multiplies the three legs and reports the gap", () => {
    const t = triangle(
      { rate: 9, best: 9, depth: 100, listings: 1 },
      { rate: 0.5, best: 0.5, depth: 100, listings: 1 },
      { rate: 0.25, best: 0.25, depth: 100, listings: 1 },
    )!;
    expect(t.factor).toBeCloseTo(1.125, 6);
    expect(t.gapPercent).toBeCloseTo(12.5, 6);
  });

  it("is undefined while any leg is missing", () => {
    const leg = { rate: 9, best: 9, depth: 100, listings: 1 };
    expect(triangle(leg, undefined, leg)).toBeUndefined();
  });
});
