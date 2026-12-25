/**
 * Snapshots in, the price list and flips out. No host here: the desktop reads snapshots from disk
 * and the browser from the worker, and both call this, so the screens show the same numbers.
 */

import {
  changePercent,
  flips,
  resolvePrices,
  type Anchor,
  type Flip,
  type PricePoint,
  type Snapshot,
} from "./economy";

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

/** One entry of the trade site's static data, which is where names, icons and groups come from. */
export interface StaticEntry {
  id: string;
  name: string;
  image?: string;
  /** The group it came from: `Currency`, `Runes`, `Fragments`, … */
  group: string;
}

/** Units an item must trade in a snapshot before its change is quoted, not computed. */
const TRADED = 500;

/** The newest snapshot plus the oldest one for the week change. `snapshots` is newest first on
 *  both hosts. */
export function buildMarket(
  league: string,
  snapshots: readonly Snapshot[],
  anchor: Anchor,
  names: Readonly<Record<string, string>>,
  entries: readonly StaticEntry[],
): MarketData {
  const newest = snapshots[0];
  if (newest === undefined)
    throw new Error("no snapshot yet, the feed publishes a few minutes after the hour");
  const oldest = snapshots.at(-1) ?? newest;

  const prices = resolvePrices(newest.markets, anchor);
  const week = oldest === newest ? undefined : resolvePrices(oldest.markets, anchor);

  // One point per snapshot, oldest first, with its epoch for the chart's x-axis.
  const trend = new Map<string, Row["trend"]>();
  if (snapshots.length > 1) {
    for (const snapshot of snapshots.toReversed()) {
      for (const [path, point] of resolvePrices(snapshot.markets, anchor)) {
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
    .filter(([path]) => path !== anchor.base)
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

  // Every flip, not the top few: the screen's filter must be able to reach any currency.
  const cards: FlipCard[] = flips(newest.markets, anchor, { limit: Infinity }).map((flip) => {
    const self = describe(flip.path);
    return {
      flip,
      name: self.name,
      bought: describe(flip.buy.currency),
      sold: describe(flip.sell.currency),
      ...(self.image === undefined ? {} : { image: self.image }),
    };
  });

  return {
    league,
    epoch: newest.epoch,
    prices,
    rows,
    ...(divine === undefined ? {} : { divine }),
    flips: cards,
    groups,
    base: { path: anchor.base, ...describe(anchor.base) },
  };
}
