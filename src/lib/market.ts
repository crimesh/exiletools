import { invoke } from "@tauri-apps/api/core";
import {
  changePercent,
  flips,
  resolvePrices,
  type Anchor,
  type Flip,
  type PricePoint,
  type Snapshot,
} from "../../src/core/data";
import type { StaticEntry } from "../../src/core/trade";
import { isTauri } from "./env";
import { client } from "./trade";

/** The exchange answers in exalted, every market quotes through chaos and divine. */
const ANCHOR: Anchor = {
  base: "Metadata/Items/Currency/CurrencyAddModToRare",
  bridges: [
    "Metadata/Items/Currency/CurrencyRerollRare",
    "Metadata/Items/Currency/CurrencyModValues",
  ],
};

/** One currency, priced. */
export interface Row {
  path: string;
  name: string;
  image?: string;
  group: string;
  /** In the base currency. */
  price: number;
  /** Percent over the week, when there is a snapshot that old. */
  change?: number;
  /** One point per snapshot, oldest first, when there is history. */
  trend: Array<{ epoch: number; price: number }>;
}

/** A flip with names and icons attached, so the card needs no lookup. */
export interface FlipCard {
  flip: Flip;
  name: string;
  image?: string;
  /** The currency either side of the trade, for the two amounts. */
  bought: { name: string; image?: string };
  sold: { name: string; image?: string };
}

export interface MarketData {
  league: string;
  epoch: number;
  /** Exalted per unit of the row's currency, keyed by path. */
  prices: Map<string, PricePoint>;
  rows: Row[];
  flips: FlipCard[];
  /** Groups that have enough priced rows to be a tab, most populated first. */
  groups: string[];
  /** Path of the base currency: the unit every price is in. */
  base: { path: string; name: string; image?: string };
  /** Exalted per divine, when this snapshot has priced one. */
  divine?: number;
}

const NO_DESKTOP = "the economy needs the desktop app, it reads snapshots from disk";

/** Ten minutes picks up a new snapshot soon after it appears. */
const TTL_MS = 10 * 60_000;

/** Units an item must trade in a snapshot before its change is quoted, not computed. */
const TRADED = 500;

interface Entry {
  at: number;
  loading: Promise<MarketData>;
  data?: MarketData;
}

const cache = new Map<string, Entry>();

function fresh(league: string): Entry | undefined {
  const entry = cache.get(league);
  if (entry === undefined) return undefined;
  if (Date.now() - entry.at < TTL_MS) return entry;
  cache.delete(league);
  return undefined;
}

/** The prices already loaded for a league, when they are recent enough to show without a wait. */
export function settledMarket(league: string): MarketData | undefined {
  return fresh(league)?.data;
}

/** Drop a league's prices, so the next load reads the snapshots again. */
export function forgetMarket(league: string): void {
  cache.delete(league);
}

/** Fetch the current hour instead of waiting for the TTL. */
export async function refreshMarket(league: string): Promise<MarketData> {
  cache.delete(league);
  if (!isTauri) throw new Error(NO_DESKTOP);
  await invoke("economy_refresh");
  return loadMarket(league);
}

export function loadMarket(league: string): Promise<MarketData> {
  const known = fresh(league);
  if (known !== undefined) return known.loading;
  const entry: Entry = { at: Date.now(), loading: fetchMarket(league) };
  entry.loading = entry.loading.then(
    (value) => {
      entry.data = value;
      return value;
    },
    (error: unknown) => {
      // A failed load is not a fact about the market, the next visit may succeed.
      cache.delete(league);
      throw error;
    },
  );
  cache.set(league, entry);
  return entry.loading;
}

async function fetchMarket(league: string): Promise<MarketData> {
  if (!isTauri) throw new Error(NO_DESKTOP);
  let snapshots = await invoke<Snapshot[]>("economy_snapshots", { league });
  if (snapshots.length === 0) {
    // First launch: ask for a snapshot now rather than showing an empty screen.
    await invoke("economy_refresh");
    snapshots = await invoke<Snapshot[]>("economy_snapshots", { league });
  }
  const newest = snapshots[0];
  if (newest === undefined)
    throw new Error("no snapshot yet, the feed publishes a few minutes after the hour");
  const oldest = snapshots.at(-1) ?? newest;

  const [names, entries] = await Promise.all([
    invoke<Record<string, string>>("economy_names"),
    staticData(),
  ]);
  const prices = resolvePrices(newest.markets, ANCHOR);
  const week = oldest === newest ? undefined : resolvePrices(oldest.markets, ANCHOR);

  // One point per snapshot, oldest first, with its epoch for the chart's x-axis.
  const trend = new Map<string, Array<{ epoch: number; price: number }>>();
  if (snapshots.length > 1) {
    for (const snapshot of snapshots.toReversed()) {
      for (const [path, point] of resolvePrices(snapshot.markets, ANCHOR)) {
        const points = trend.get(path) ?? [];
        points.push({ epoch: snapshot.epoch, price: point.price });
        trend.set(path, points);
      }
    }
  }

  const byName = new Map<string, StaticEntry>();
  for (const entry of entries) byName.set(entry.name.toLowerCase(), entry);
  const describe = (path: string): { name: string; image?: string; group: string } => {
    const name = names[path] ?? path.split("/").pop() ?? path;
    const entry = byName.get(name.toLowerCase());
    return {
      name,
      group: entry?.group ?? "Other",
      ...(entry?.image === undefined ? {} : { image: entry.image }),
    };
  };

  const rows: Row[] = [...prices]
    .filter(([path]) => path !== ANCHOR.base)
    .map(([path, point]) => {
      const previous = week?.get(path);
      // Under a few hundred units an hour one small trade moves the mean 100x: a +9000% mover
      // nobody can act on.
      const change =
        previous === undefined ||
        previous.price < 1 ||
        point.price < 1 ||
        previous.volume < TRADED ||
        point.volume < TRADED
          ? undefined
          : changePercent(previous.price, point.price);
      return {
        path,
        ...describe(path),
        price: point.price,
        ...(change === undefined ? {} : { change }),
        trend: trend.get(path) ?? [],
      };
    })
    // Dearest first: that is the order a player reads a price list in.
    .sort((a, b) => b.price - a.price);

  const counts = new Map<string, number>();
  for (const row of rows) counts.set(row.group, (counts.get(row.group) ?? 0) + 1);
  const groups = [...counts]
    .filter(([, count]) => count >= 5)
    .toSorted((a, b) => b[1] - a[1])
    .slice(0, 6)
    .map(([group]) => group);

  const divine = rows.find((row) => row.name === "Divine Orb")?.price;

  return {
    league,
    epoch: newest.epoch,
    prices,
    rows,
    ...(divine === undefined ? {} : { divine }),
    // Every flip, not the top few: the screen's filter must be able to reach any currency.
    flips: decorate(flips(newest.markets, ANCHOR, { limit: Infinity }), describe),
    groups,
    base: { path: ANCHOR.base, ...describe(ANCHOR.base) },
  };
}

/** A card matches when any of its three currency names contains the typed text. */
export function flipMatches(row: FlipCard, query: string): boolean {
  const needle = query.trim().toLowerCase();
  if (needle === "") return true;
  return [row.name, row.bought.name, row.sold.name].some((name) =>
    name.toLowerCase().includes(needle),
  );
}

/** Attach names and icons: a flip only carries currency paths. */
function decorate(
  rows: readonly Flip[],
  describe: (path: string) => { name: string; image?: string; group: string },
): FlipCard[] {
  return rows.map((flip) => {
    const self = describe(flip.path);
    return {
      flip,
      name: self.name,
      bought: describe(flip.buy.currency),
      sold: describe(flip.sell.currency),
      ...(self.image === undefined ? {} : { image: self.image }),
    };
  });
}

/** 855 KB, changes on patch. Also the only source of icons. */
let staticCache: Promise<StaticEntry[]> | undefined;

function staticData(): Promise<StaticEntry[]> {
  staticCache ??= client.staticEntries().catch((error: unknown) => {
    staticCache = undefined;
    throw error;
  });
  return staticCache;
}

/** Currencies a listing may be priced in besides the unit everything is read in. Vaal and annul
 *  are here because GGG's rates are stale and sellers list in them. Chaos, divine and mirror
 *  hide the amount when lone. */
const READ_IN_EXALT: Record<string, string> = {
  chaos: "Metadata/Items/Currency/CurrencyRerollRare",
  divine: "Metadata/Items/Currency/CurrencyModValues",
  vaal: "Metadata/Items/Currency/CurrencyCorrupt",
  annul: "Metadata/Items/Currency/CurrencyRemoveMod",
  mirror: "Metadata/Items/Currency/CurrencyDuplicate",
};

/** Past this many divine the listing already reads as a divine figure. */
const ROUND_DIVINE = 1.2;

/** What one listing really asks, in the unit that fits it: exalted under a divine, divine past it.
 *  Rates are already in exalted, so nothing is divided twice. A divine listing over the mark
 *  gets nothing back, `2 divine` already says it. */
export function convertedPrice(
  data: MarketData,
  price: { amount: number; currency: string },
): { amount: number; unit: "ex" | "div" } | undefined {
  const path = READ_IN_EXALT[price.currency];
  if (path === undefined) return undefined;
  const rate = data.prices.get(path)?.price;
  if (rate === undefined) return undefined;
  const exalts = price.amount * rate;
  const divine = data.prices.get(READ_IN_EXALT["divine"] ?? "")?.price;
  if (divine === undefined || divine === 0) return { amount: exalts, unit: "ex" };
  const inDivine = exalts / divine;
  if (inDivine < ROUND_DIVINE) return { amount: exalts, unit: "ex" };
  return price.currency === "divine" ? undefined : { amount: inDivine, unit: "div" };
}

/** What one unit of `from` is worth in `to`, from the same prices the list shows. */
export function convert(
  data: MarketData,
  from: string,
  to: string,
  amount = 1,
): number | undefined {
  const a = data.prices.get(from)?.price;
  const b = data.prices.get(to)?.price;
  if (a === undefined || b === undefined || b === 0) return undefined;
  return (amount * a) / b;
}
