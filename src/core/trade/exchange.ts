/** `POST /api/trade2/exchange/{realm}/{league}` for bulk currency. `exchange` is what the searcher
 * pays, `item` what they get. `result` is keyed by listing id, and one direction can be empty. */

export interface ExchangeOffer {
  pay: { currency: string; amount: number };
  get: { currency: string; amount: number; stock: number };
  indexed?: string;
  seller?: string;
}

/** A price for one pair, plus the evidence behind it. */
export interface Quote {
  /** How much `to` one `from` is worth, median across listings. */
  rate: number;
  /** Best rate on offer, the most `to` per `from` anyone will give. */
  best: number;
  /** The trade size this rate is good for. */
  depth: number;
  listings: number;
  /** ISO time of the newest listing. */
  freshest?: string;
}

interface RawOffer {
  exchange?: { currency?: unknown; amount?: unknown };
  item?: { currency?: unknown; amount?: unknown; stock?: unknown };
}

interface RawListing {
  indexed?: unknown;
  account?: { name?: unknown };
  offers?: RawOffer[];
}

function num(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

/** Every offer in a response, flattened. Tolerates a missing `result`. */
export function parseExchange(body: unknown): ExchangeOffer[] {
  const result = (body as { result?: unknown } | null)?.result;
  if (!result || typeof result !== "object") return [];
  const entries = Array.isArray(result) ? result : Object.values(result as Record<string, unknown>);
  const offers: ExchangeOffer[] = [];
  for (const entry of entries) {
    const listing = (entry as { listing?: RawListing } | undefined)?.listing;
    for (const offer of listing?.offers ?? []) {
      const payCurrency = offer.exchange?.currency;
      const getCurrency = offer.item?.currency;
      const payAmount = num(offer.exchange?.amount);
      const getAmount = num(offer.item?.amount);
      if (typeof payCurrency !== "string" || typeof getCurrency !== "string") continue;
      if (!payAmount || !getAmount || payAmount <= 0 || getAmount <= 0) continue;
      const seller = listing?.account?.name;
      const indexed = listing?.indexed;
      offers.push({
        pay: { currency: payCurrency, amount: payAmount },
        get: { currency: getCurrency, amount: getAmount, stock: num(offer.item?.stock) ?? 0 },
        ...(typeof indexed === "string" ? { indexed } : {}),
        ...(typeof seller === "string" ? { seller } : {}),
      });
    }
  }
  return offers;
}

/** Median, not best, the cheapest listing is usually mispriced or expired. */
export function quote(
  offers: readonly ExchangeOffer[],
  from: string,
  to: string,
): Quote | undefined {
  const matching = offers.filter((o) => o.pay.currency === from && o.get.currency === to);
  if (matching.length === 0) return undefined;
  const rates = matching.map((o) => o.get.amount / o.pay.amount).sort((a, b) => a - b);
  const middle = Math.floor(rates.length / 2);
  const median =
    rates.length % 2 === 1
      ? (rates[middle] as number)
      : ((rates[middle - 1] as number) + (rates[middle] as number)) / 2;
  const newest = matching
    .map((o) => o.indexed)
    .filter((iso): iso is string => typeof iso === "string")
    .sort()
    .at(-1);
  return {
    rate: median,
    best: rates[rates.length - 1] as number,
    depth: Math.max(...matching.map((o) => o.get.stock)),
    listings: matching.length,
    ...(newest === undefined ? {} : { freshest: newest }),
  };
}

/** One currency priced in chaos, from whichever direction the league answered. */
export interface CurrencyPrice {
  id: string;
  /** Chaos you receive for one unit. */
  sellRate?: number;
  /** Chaos you pay for one unit. */
  buyRate?: number;
  /** Behind the better side. */
  depth: number;
  listings: number;
  /** ISO time of the newest listing used. */
  freshest?: string;
}

/** Chaos per unit. The API answers target-per-source, the inverse on the chaos side: taken
 * backwards it is a silent 81x error. */
export function currencyPrice(
  id: string,
  selling: readonly ExchangeOffer[],
  buying: readonly ExchangeOffer[],
): CurrencyPrice {
  const sell = quote(selling, id, "chaos");
  const inverse = quote(buying, "chaos", id);
  const freshest = [sell?.freshest, inverse?.freshest]
    .filter((iso) => typeof iso === "string")
    .toSorted()
    .at(-1);
  return {
    id,
    ...(sell === undefined ? {} : { sellRate: sell.rate }),
    // inverse.rate is units of id per chaos, so the cost of one id is its reciprocal.
    ...(inverse === undefined ? {} : { buyRate: 1 / inverse.rate }),
    depth: Math.max(sell?.depth ?? 0, inverse?.depth ?? 0),
    listings: (sell?.listings ?? 0) + (inverse?.listings ?? 0),
    ...(freshest === undefined ? {} : { freshest: freshest as string }),
  };
}

export interface Triangle {
  /** `to`-per-`from` per leg, the product is the round-trip multiplier. */
  legs: [number, number, number];
  /** Above 1 the triangle pays more than holding chaos. */
  factor: number;
  /** Gain or loss against keeping the currency. */
  gapPercent: number;
}

/** chaos → divine → exalted → chaos. Undefined unless all three legs priced. */
export function triangle(
  chaosDivine: Quote | undefined,
  divineExalted: Quote | undefined,
  exaltedChaos: Quote | undefined,
): Triangle | undefined {
  if (!chaosDivine || !divineExalted || !exaltedChaos) return undefined;
  const legs: [number, number, number] = [chaosDivine.rate, divineExalted.rate, exaltedChaos.rate];
  const factor = legs[0] * legs[1] * legs[2];
  return { legs, factor, gapPercent: (factor - 1) * 100 };
}
