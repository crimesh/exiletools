/**
 * GGG's currency exchange feed: one hourly document with every pair's volume and ratio band.
 * A pair quotes an exchange, not a price, so prices derive from one base outward.
 */

/** As stored by the Rust supervisor. */
export interface Market {
  /** Index into the snapshot's `leagues`. */
  league: number;
  /** Metadata paths, e.g. `Metadata/Items/Currency/CurrencyRerollRare`. */
  a: string;
  b: string;
  /** Volume traded on each side. */
  va: number;
  vb: number;
  /** Trades landed between `lb/la` and `hb/ha`. */
  la: number;
  lb: number;
  ha: number;
  hb: number;
  /** Stock behind each side. */
  sa: number;
  sb: number;
}

export interface Snapshot {
  epoch: number;
  leagues: string[];
  markets: Market[];
}

/** Priced in the base currency, with the stock and volume behind it. */
export interface PricePoint {
  price: number;
  stock: number;
  volume: number;
}

/** The base is priced as 1, each bridge may quote against the base or an earlier bridge. */
export interface Anchor {
  base: string;
  /** In order: each may quote against the base or an earlier bridge. */
  bridges: readonly string[];
}

/**
 * Volume-weighted so the pair that traded most decides. Volume is the only filter: no trade,
 * no ratio.
 */
export function resolvePrices(markets: readonly Market[], anchor: Anchor): Map<string, PricePoint> {
  const quotes: Quote[] = [];
  for (const market of markets) {
    if (market.va > 0 && market.vb > 0) {
      // `va` units of `a` traded for `vb` units of `b`, so one `a` buys `vb / va` of `b`.
      quotes.push({
        from: market.a,
        to: market.b,
        ratio: market.vb / market.va,
        volume: market.vb,
        stock: market.sa,
      });
      quotes.push({
        from: market.b,
        to: market.a,
        ratio: market.va / market.vb,
        volume: market.va,
        stock: market.sb,
      });
    }
  }

  // The base is the yardstick. Its volume is what the bridges are weighed against.
  const baseVolume = quotes.reduce(
    (sum, quote) => (quote.from === anchor.base ? sum + quote.volume : sum),
    0,
  );
  const prices = new Map<string, PricePoint>([
    [anchor.base, { price: 1, stock: 0, volume: baseVolume }],
  ]);

  for (const bridge of anchor.bridges) {
    if (bridge !== anchor.base) weigh(prices, quotes, bridge);
  }
  // Everything else in a fixed order, so two runs over one snapshot agree to the last digit.
  const rest = [...new Set(quotes.map((quote) => quote.from))]
    .filter((path) => !prices.has(path))
    .sort();
  for (const path of rest) weigh(prices, quotes, path);

  return prices;
}

interface Quote {
  from: string;
  to: string;
  ratio: number;
  volume: number;
  stock: number;
}

/** From every counterparty that already has a price. */
function weigh(prices: Map<string, PricePoint>, quotes: readonly Quote[], path: string): void {
  let weighted = 0;
  let volume = 0;
  let stock = 0;
  for (const quote of quotes) {
    if (quote.from !== path) continue;
    const counterparty = prices.get(quote.to);
    if (counterparty === undefined) continue;
    weighted += quote.ratio * counterparty.price * quote.volume;
    volume += quote.volume;
    stock = Math.max(stock, quote.stock);
  }
  if (volume > 0) prices.set(path, { price: weighted / volume, stock, volume });
}

/**
 * Low end first. The feed quotes integer ratios, so this is how far a pair's price moved:
 * 388-480 exalted per divine is real, 13-17 chaos is deep.
 */
export function ratioBand(market: Market): { low: number; high: number } | undefined {
  if (market.la <= 0 || market.lb <= 0 || market.ha <= 0 || market.hb <= 0) return undefined;
  const low = market.lb / market.la;
  const high = market.hb / market.ha;
  return low <= high ? { low, high } : { low: high, high: low };
}

/**
 * Buy where a market quotes cheapest, sell where another fetches most. Crossing one market's own
 * band is not a flip, the low of an hour already happened.
 */
export interface Flip {
  /** The currency being bought and sold. */
  path: string;
  /** Per unit of `path`, at the cheap market. */
  buy: { currency: string; amount: number };
  /** Per unit of `path`, at the dear market. */
  sell: { currency: string; amount: number };
  /** Units of `path` both markets can fill. */
  size: number;
  /** In base currency, if the whole size fills. */
  profit: number;
  /** Against the money put in, at both legs' best fills. */
  profitPercent: number;
  /** At both markets' average trade, so not one lucky print. */
  profitFloor: number;
  risk: "deep" | "medium" | "thin";
}

export interface FlipOptions {
  /** A leg below this volume is noise, not a price. */
  minVolume?: number;
  /** How far a leg may sit from the resolved price before it is a bad print. */
  maxDeviation?: number;
  /** Absurd margins are a thin market, not a trade. */
  maxMargin?: number;
  limit?: number;
}

export function flips(
  markets: readonly Market[],
  anchor: Anchor,
  options: FlipOptions = {},
): Flip[] {
  const { minVolume = 100, maxDeviation = 3, maxMargin = 100, limit = 12 } = options;
  const prices = resolvePrices(markets, anchor);

  // Both directions of every market, as "what one unit of `from` costs in base currency".
  const legs = new Map<string, Leg[]>();
  const add = (from: string, leg: Leg) => {
    const list = legs.get(from);
    if (list === undefined) legs.set(from, [leg]);
    else list.push(leg);
  };
  for (const market of markets) {
    const band = ratioBand(market);
    const a = prices.get(market.a);
    const b = prices.get(market.b);
    if (band === undefined || a === undefined || b === undefined) continue;
    add(market.a, {
      other: market.b,
      ask: band.low * b.price,
      bid: band.high * b.price,
      ratio: band.low,
      bidRatio: band.high,
      mean: market.vb / market.va,
      volume: market.vb,
      size: Math.min(market.sa, market.sb / band.low),
    });
    add(market.b, {
      other: market.a,
      ask: (1 / band.high) * a.price,
      bid: (1 / band.low) * a.price,
      // One `b` costs `1/high` of `a`, so that is the ratio to quote.
      ratio: 1 / band.high,
      bidRatio: 1 / band.low,
      mean: market.va / market.vb,
      volume: market.va,
      size: Math.min(market.sb, market.sa * band.high),
    });
  }

  const rows: Flip[] = [];
  for (const [path, all] of legs) {
    const price = prices.get(path)?.price;
    if (price === undefined) continue;
    // Only quotes near the resolved price: 100x the consensus is a mis-signed print or a
    // different thing with the same name, and profit from it is fiction.
    const sane = all.filter(
      (leg) =>
        leg.volume >= minVolume &&
        leg.size > 0 &&
        leg.ask >= price / maxDeviation &&
        leg.ask <= price * maxDeviation,
    );
    let best: { buy: Leg; sell: Leg; margin: number; profit: number; floor: number } | undefined;
    for (const buy of sane) {
      for (const sell of sane) {
        if (buy === sell) continue;
        // Average trades at both legs must profit, else the edge is one lucky print.
        const floor =
          (sell.mean * prices.get(sell.other)!.price) / (buy.mean * prices.get(buy.other)!.price) -
          1;
        if (floor <= 0) continue;
        const profit = Math.min(buy.size, sell.size) * (sell.bid - buy.ask);
        if (profit <= 0 || (best !== undefined && profit <= best.profit)) continue;
        const margin = (sell.bid / buy.ask - 1) * 100;
        if (margin > maxMargin) continue;
        best = { buy, sell, margin, profit, floor: floor * 100 };
      }
    }
    if (best === undefined) continue;
    rows.push({
      path,
      buy: { currency: best.buy.other, amount: best.buy.ratio },
      sell: { currency: best.sell.other, amount: best.sell.bidRatio },
      size: Math.min(best.buy.size, best.sell.size),
      profit: best.profit,
      profitPercent: best.margin,
      profitFloor: best.floor,
      risk: riskBand(Math.min(best.buy.size, best.sell.size)),
    });
  }
  return rows.toSorted((a, b) => b.profit - a.profit).slice(0, limit);
}

/** One side of a market. */
interface Leg {
  /** The currency this leg is paid in. */
  other: string;
  /** Base-currency cost of one unit, at the low end of the band. */
  ask: number;
  /** Base-currency proceeds, at the high end. */
  bid: number;
  /** Counterparty units per unit at `ask`. */
  ratio: number;
  /** Counterparty units per unit at `bid`. */
  bidRatio: number;
  /** Counterparty units per unit at this hour's average trade. */
  mean: number;
  volume: number;
  size: number;
}

/** Under 20 units the seller may log off mid-trade. */
export function riskBand(size: number): "deep" | "medium" | "thin" {
  if (size >= 100) return "deep";
  return size >= 20 ? "medium" : "thin";
}

/** Undefined when there is nothing to compare. */
export function changePercent(
  from: number | undefined,
  to: number | undefined,
): number | undefined {
  if (from === undefined || to === undefined || from === 0) return undefined;
  return ((to - from) / from) * 100;
}

/** Callers never juggle the raw index. */
export function marketsOf(snapshot: Snapshot, league: string): Market[] {
  const index = snapshot.leagues.indexOf(league);
  return index < 0 ? [] : snapshot.markets.filter((market) => market.league === index);
}

/** One market as the feed writes it: a pair, plus one entry per side in each map. */
interface RawMarket {
  league: string;
  market_pair: [string, string];
  volume_traded?: Record<string, number>;
  lowest_stock?: Record<string, number>;
  lowest_ratio?: Record<string, number>;
  highest_ratio?: Record<string, number>;
}

/**
 * The feed's document reduced to what a price needs. The worker serves the feed as it comes and
 * both hosts reduce it here, so a browser and the desktop agree to the last digit.
 */
export function reduceFeed(raw: { markets?: RawMarket[] }, epoch: number): Snapshot {
  const leagues: string[] = [];
  const markets: Market[] = [];
  for (const market of raw.markets ?? []) {
    const [a, b] = market.market_pair;
    if (a === undefined || b === undefined) continue;
    let league = leagues.indexOf(market.league);
    if (league < 0) {
      leagues.push(market.league);
      league = leagues.length - 1;
    }
    // A side the feed left out traded nothing, and zero is how the rest of the code reads that.
    const at = (map: Record<string, number> | undefined, key: string): number => map?.[key] ?? 0;
    markets.push({
      league,
      a,
      b,
      va: at(market.volume_traded, a),
      vb: at(market.volume_traded, b),
      la: at(market.lowest_ratio, a),
      lb: at(market.lowest_ratio, b),
      ha: at(market.highest_ratio, a),
      hb: at(market.highest_ratio, b),
      sa: at(market.lowest_stock, a),
      sb: at(market.lowest_stock, b),
    });
  }
  return { epoch, leagues, markets };
}
