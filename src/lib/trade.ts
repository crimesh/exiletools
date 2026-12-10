import { invoke } from "@tauri-apps/api/core";
import {
  FETCH_LIMITS,
  RateLimiter,
  TRADE_LIMITS,
  TradeClient,
  buildQuery,
  parseItemText,
  parseSearchUrl,
  searchUrlTarget,
  type BaseIndex,
  type Listing,
  type ModType,
  type ParsedItem,
  type QueryPlan,
  type StatIndex,
  type Store,
} from "../../src/core/trade";
import { defaultContext } from "../../src/core/trade";
import { usePriceCheck } from "../store/pricecheck";
import { useSettings } from "../store/settings";
import { appFetch, isTauri } from "./env";

/** The budget lives in Rust. The overlay is a second webview in the same process, so a limiter
 *  here would be a second budget on one IP: both windows would think they had it all. */
const shared: Store | undefined = isTauri
  ? {
      take: (policy, windows) =>
        invoke<number>("budget_take", {
          policy,
          windows: windows.map((window) => [window.count, window.seconds]),
        }),
      penalize: (seconds) => void invoke("budget_penalize", { seconds }),
      snapshot: () => invoke<Record<string, number[]>>("budget_snapshot"),
    }
  : undefined;

/** One client for the app: the budget is per IP. */
export const client = new TradeClient({
  context: defaultContext(),
  // Separate windows, search is 5/10 s and fetch 12/4 s.
  limiter: new RateLimiter(TRADE_LIMITS, Date.now, shared, "search"),
  fetchLimiter: new RateLimiter(FETCH_LIMITS, Date.now, shared, "fetch"),
  fetchImpl: appFetch,
});

/** Everything a check takes besides the paste and the league. Both windows pass the same shape. */
export interface CheckOptions {
  status?: "online" | "securable" | "any";
  filter?: (item: ParsedItem) => ParsedItem;
  /** Lines left out of the search, and the candidate stat per line. */
  ignore?: readonly string[];
  pick?: Readonly<Record<string, number>>;
  /** Overrides the roll read from the item. */
  bounds?: Readonly<Record<string, { min?: number | ""; max?: number | "" }>>;
  /** Property filters switched off, by key. */
  ignoreProps?: readonly string[];
  /** One pseudo filter for the resistance or attribute lines. */
  pseudo?: boolean;
  /** The base index, when a caller already has it. */
  bases?: BaseIndex;
}

export interface PriceCheckResult {
  item: ParsedItem;
  plan: QueryPlan;
  listings: Awaited<ReturnType<TradeClient["fetch"]>>;
  /** Every id the search returned, in the site's order, so more pages can be fetched. */
  ids: string[];
  total: number;
  /** Reopens the result on the trade site. */
  queryId: string;
  /** The exact query found nothing, so one mod was made optional. */
  relaxed: boolean;
}

/** An item paste has one of these, prose has none. A base alone is still a valid search. */
function looksLikeItem(item: ParsedItem): boolean {
  return (
    item.rarity !== "unknown" ||
    item.itemLevel !== undefined ||
    item.mods.length > 0 ||
    Object.keys(item.properties).length > 0
  );
}
const FETCH_CHUNK = 10;

/** The mod type each setting gates. `base` is the base type, not a mod line. */
const PRESELECT_KEYS = {
  preselectBase: "base",
  preselectExplicit: "explicit",
  preselectImplicit: "implicit",
  preselectCrafted: "crafted",
  preselectEnchant: "enchant",
  preselectRune: "rune",
} as const satisfies Record<string, ModType | "base">;

/** Drop what the user unticked. An untagged line is explicit. Fractured and desecrated stay. */
export function filterModLines(
  item: ParsedItem,
  allowed: Partial<Record<keyof typeof PRESELECT_KEYS, boolean>>,
): ParsedItem {
  const keepType = (type: ModType | undefined) => {
    const key = Object.entries(PRESELECT_KEYS).find(
      ([, value]) => value === (type ?? "explicit"),
    )?.[0];
    return key === undefined || allowed[key as keyof typeof PRESELECT_KEYS] !== false;
  };
  const baseType = allowed.preselectBase === false ? "" : item.baseType;
  return { ...item, modLines: item.modLines.filter((line) => keepType(line.type)), baseType };
}

/** A trade search URL rather than item text. */
export { searchUrlTarget };

/** The trade site answers a fetch in its own order, so "cheapest" is only true if we sort.
 *  An unpriced listing sorts last, never first. */
export function cheapestFirst(listings: readonly Listing[]): Listing[] {
  return listings.toSorted((a, b) => (a.price?.amount ?? Infinity) - (b.price?.amount ?? Infinity));
}

/** The price curve of a page of listings: 10th, median, 90th, all in one currency.
 *  Mixed currencies are flagged rather than converted, the rates live in the economy tab. */
export interface Spread {
  p10: number;
  median: number;
  p90: number;
  /** In the spelling the listing carries (`divine`, not `div`). */
  currency: string;
  /** Another currency was in the page, so the three are not comparable. */
  mixed: boolean;
  /** Priced listings behind the numbers. */
  count: number;
}

/** Nearest rank on the sorted prices, so every number is a real listing. Unpriced rows are
 *  left out, one listing has no spread. */
export function priceSpread(listings: readonly Listing[]): Spread | undefined {
  const priced = listings.flatMap((listing) =>
    listing.price === undefined ? [] : [{ ...listing.price }],
  );
  const currency = priced[0]?.currency;
  if (priced.length < 2 || currency === undefined) return undefined;
  const amounts = priced.map((price) => price.amount).toSorted((a, b) => a - b);
  const rank = (percent: number) =>
    amounts[Math.ceil((percent / 100) * amounts.length) - 1] as number;
  return {
    p10: rank(10),
    median: rank(50),
    p90: rank(90),
    currency,
    mixed: priced.some((price) => price.currency !== currency),
    count: amounts.length,
  };
}

/** The id in a trade URL is the whole query, so this decodes, posts and fetches a page. */
export async function checkTradeUrl(
  text: string,
  trade: Pick<TradeClient, "search" | "fetch"> = client,
): Promise<{
  league: string;
  listings: Awaited<ReturnType<TradeClient["fetch"]>>;
  ids: string[];
  total: number;
  queryId: string;
  label: string;
}> {
  const { league, query } = await parseSearchUrl(text);
  const search = await trade.search(league, query);
  const listings = await trade.fetch(search.result.slice(0, FETCH_CHUNK), search.id);
  return {
    league,
    listings: cheapestFirst(listings),
    ids: search.result,
    total: search.total,
    queryId: search.id,
    // No item name to take: the decoded query is the closest thing to one.
    label: [query.query.name, query.query.type].filter((part) => part !== undefined).join(" "),
  };
}

/** The next page of a search already on screen: the ids after the ones loaded. */
export async function moreListings(
  ids: readonly string[],
  queryId: string,
  loaded: number,
  trade: Pick<TradeClient, "fetch"> = client,
): Promise<Listing[]> {
  return cheapestFirst(await trade.fetch(ids.slice(loaded, loaded + FETCH_CHUNK), queryId));
}

/** The query an item produces, before any network call. Static data only, which lets a window
 *  show its mods and let the user edit them before spending a search. */
export function planQuery(
  item: ParsedItem,
  index: StatIndex,
  options: CheckOptions = {},
): { item: ParsedItem; plan: QueryPlan } {
  // The filter runs once, here: a caller that also filtered would apply it twice.
  const filtered = options.filter ? options.filter(item) : item;
  const plan = buildQuery(filtered, index, {
    ...(options.bases === undefined ? {} : { bases: options.bases }),
    ...(options.status === undefined ? {} : { status: options.status }),
    ...(options.ignore === undefined ? {} : { ignore: options.ignore }),
    ...(options.pick === undefined ? {} : { pick: options.pick }),
    ...(options.bounds === undefined ? {} : { bounds: options.bounds }),
    ...(options.ignoreProps === undefined ? {} : { ignoreProps: options.ignoreProps }),
    ...(options.pseudo === undefined ? {} : { pseudo: options.pseudo }),
  });
  return { item: filtered, plan };
}

export async function priceCheck(
  text: string,
  league: string,
  trade: Pick<TradeClient, "statIndex" | "baseIndex" | "search" | "fetch"> = client,
  options: CheckOptions = {},
): Promise<PriceCheckResult> {
  // Trade-site and Discord pastes carry no `Item Class:` line, so the parse decides.
  const parsed = parseItemText(text);
  if (!looksLikeItem(parsed)) {
    const error = new Error("not an item, copy one in game first");
    error.name = "NotAnItem";
    throw error;
  }
  // The items payload is an extra: losing it costs a wrong base type, not the whole search.
  const [index, bases] = await Promise.all([
    trade.statIndex(),
    trade.baseIndex().catch(() => undefined),
  ]);
  const { item, plan } = planQuery(parsed, index, {
    ...options,
    ...(bases === undefined ? {} : { bases }),
  });
  let search = await trade.search(league, plan.query);
  // An exact query that finds nothing is the dead end: the same mods, one of them optional.
  let relaxed = false;
  if (search.total === 0 && plan.relaxed !== undefined) {
    search = await trade.search(league, plan.relaxed);
    relaxed = true;
  }
  const listings = await trade.fetch(search.result.slice(0, FETCH_CHUNK), search.id);
  // Both windows label the first row "cheapest", so the order has to come from the price.
  return {
    item,
    plan,
    listings: cheapestFirst(listings),
    ids: search.result,
    total: search.total,
    queryId: search.id,
    relaxed,
  };
}

/** Whatever the paste produced. */
export interface ClipboardSearch {
  /** Absent for a URL, which carries its own filters. */
  item?: ParsedItem;
  plan?: QueryPlan;
  listings: Awaited<ReturnType<TradeClient["fetch"]>>;
  ids: string[];
  total: number;
  /** A URL brings its own. */
  league: string;
  queryId: string;
  /** A URL has no item name, so its query names the history entry. */
  label?: string;
}

/** What both price-check windows pass: their own filter state, plus the shared search settings. */
export function clipboardSearchOptions(): CheckOptions {
  const { off, pick, bounds, propsOff } = usePriceCheck.getState();
  const { tradeStatus, searchDefaults, pseudo } = useSettings.getState();
  return {
    status: tradeStatus,
    filter: (parsed) => filterModLines(parsed, searchDefaults),
    ignore: [...off],
    pick,
    bounds,
    ignoreProps: [...propsOff],
    pseudo,
  };
}

/** The clipboard, item or trade URL. Both windows go through this. */
export async function searchClipboard(
  text: string,
  league: string | undefined,
  options: Parameters<typeof priceCheck>[3] = {},
  trade: Parameters<typeof priceCheck>[2] = client,
): Promise<ClipboardSearch> {
  if (searchUrlTarget(text) !== undefined) {
    const result = await checkTradeUrl(text, trade);
    return { ...result };
  }
  // Only the item branch needs a league.
  if (league === undefined) throw new Error("pick a league first");
  return { ...(await priceCheck(text, league, trade, options)), league };
}

/** A price with a readable number of decimals: 0.333 divine must not read as 0.3. */
export function shortAmount(amount: number): string {
  if (amount >= 10) return String(Math.round(amount));
  if (amount >= 1) return amount.toFixed(2).replace(/\.?0+$/, "");
  // Below a thousandth the rounding would print "0.", which says nothing useful.
  if (amount < 0.001) return "<0.001";
  return amount.toFixed(3).replace(/0+$/, "");
}

/** A stack listing is priced for the whole stack, so the row hides what one unit costs. */
export function unitPrice(listing: {
  price?: { amount: number; currency: string };
  stackSize?: number;
}): { each: number; size: number; currency: string } | undefined {
  const size = listing.stackSize;
  if (listing.price === undefined || size === undefined || size <= 1) return undefined;
  return { each: listing.price.amount / size, size, currency: listing.price.currency };
}
