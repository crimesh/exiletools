import { invoke } from "@tauri-apps/api/core";
import {
  buildMarket,
  marketsOf,
  reduceFeed,
  type Anchor,
  type FlipCard,
  type MarketData,
  type Row,
  type Snapshot,
  type StaticEntry,
} from "../core/data";
import { isTauri } from "./env";

export type { FlipCard, MarketData, Row };

/** Empty `VITE_API` means the worker's own origin, which is how the page is deployed. */
const API = ((import.meta.env.VITE_API as string | undefined) ?? "").replace(/\/$/, "");
const ASSETS = (import.meta.env.VITE_ASSETS as string | undefined) ?? "https://www.pathofexile.com";

const api = (path: string): string => `${API}${path}`;

/** The exchange answers in exalted, every market quotes through chaos and divine. */
const ANCHOR: Anchor = {
  base: "Metadata/Items/Currency/CurrencyAddModToRare",
  bridges: [
    "Metadata/Items/Currency/CurrencyRerollRare",
    "Metadata/Items/Currency/CurrencyModValues",
  ],
};

/** Ten minutes picks up a new snapshot soon after it appears. */
const TTL_MS = 10 * 60_000;

/** Hours a browser asks for: one per hour for a day, then a week's worth is too many requests. */
const WEB_HOURS = 24;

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
  if (isTauri) await invoke("economy_refresh");
  return loadMarket(league);
}

export function loadMarket(league: string): Promise<MarketData> {
  const known = fresh(league);
  if (known !== undefined) return known.loading;
  const entry: Entry = {
    at: Date.now(),
    loading: isTauri ? fetchDesktop(league) : fetchWeb(league),
  };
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

/** Snapshots from disk, names from the items file, icons from the trade site. */
async function fetchDesktop(league: string): Promise<MarketData> {
  let snapshots = await invoke<Snapshot[]>("economy_snapshots", { league });
  if (snapshots.length === 0) {
    // First launch: ask for a snapshot now rather than showing an empty screen.
    await invoke("economy_refresh");
    snapshots = await invoke<Snapshot[]>("economy_snapshots", { league });
  }
  const [names, entries] = await Promise.all([
    invoke<Record<string, string>>("economy_names"),
    staticData(),
  ]);
  return buildMarket(league, snapshots, ANCHOR, names, entries);
}

/** The worker serves the feed as it came; parsing there would burn the free plan's CPU. */
async function fetchWeb(league: string): Promise<MarketData> {
  const [epochs, data] = await Promise.all([storedHours(), baked()]);
  const feeds = await Promise.all(
    epochs.slice(0, WEB_HOURS).map(async (epoch) => {
      const res = await fetch(api(`/economy/${epoch}`));
      if (!res.ok) throw new Error(`snapshot ${epoch}: HTTP ${res.status}`);
      return reduceFeed(await res.json(), epoch);
    }),
  );
  const mine = feeds
    .map((snapshot) => ({ ...snapshot, markets: marketsOf(snapshot, league) }))
    .filter((snapshot) => snapshot.markets.length > 0);
  return buildMarket(league, mine, ANCHOR, data.names, data.entries);
}

/** Leagues the newest snapshot mentions, challenge league first. A browser cannot ask GGG. */
export async function webLeagues(): Promise<string[]> {
  const res = await fetch(api("/economy"));
  if (!res.ok) return [];
  const snapshot = reduceFeed(await res.json(), 0);
  // The feed lists the challenge league first, and `keptLeague` relies on that.
  return [...new Set(snapshot.leagues)];
}

/** The hours the worker has stored, newest first. */
async function storedHours(): Promise<number[]> {
  const res = await fetch(api("/economy/hours"));
  if (!res.ok) throw new Error(`hours: HTTP ${res.status}`);
  return res.json();
}

/** Names, icons and groups, baked at build time because GGG sends no CORS headers. */
interface Baked {
  names: Record<string, string>;
  entries: StaticEntry[];
}

let bakedCache: Promise<Baked> | undefined;

function baked(): Promise<Baked> {
  bakedCache ??= import("../web/data/economy.json").then(
    (module) => {
      const data = module.default as {
        names: Record<string, string>;
        groups: Array<{ id: string; entries: Array<{ id: string; text: string; image?: string }> }>;
      };
      const entries = data.groups.flatMap((group) =>
        group.entries.map((entry) => ({
          id: entry.id,
          name: entry.text,
          group: group.id,
          ...(entry.image === undefined ? {} : { image: `${ASSETS}${entry.image}` }),
        })),
      );
      return { names: data.names, entries };
    },
    (error: unknown) => {
      bakedCache = undefined;
      throw error;
    },
  );
  return bakedCache;
}

/** 855 KB, changes on patch. Also the only source of icons. Imported here, not at the top, so a
 *  browser never downloads the trade client. */
let staticCache: Promise<StaticEntry[]> | undefined;

function staticData(): Promise<StaticEntry[]> {
  // A failed load is forgotten, so a later visit retries instead of reusing the rejection.
  staticCache ??= import("./trade")
    .then((module) => module.client.staticEntries())
    .catch((error: unknown) => {
      staticCache = undefined;
      throw error;
    });
  return staticCache;
}

/** A card matches when any of its three currency names contains the typed text. */
export function flipMatches(row: FlipCard, query: string): boolean {
  const needle = query.trim().toLowerCase();
  if (needle === "") return true;
  return [row.name, row.bought.name, row.sold.name].some((name) =>
    name.toLowerCase().includes(needle),
  );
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
