import type { TradeContext } from "./endpoints";
import { REALM, assetUrl, exchangeUrl, fetchUrl, searchUrl, staticDataUrl } from "./endpoints";
import type { BaseIndex } from "./bases";
import { buildBaseIndex, parseItemsPayload } from "./bases";
import type { Limiter, WindowState } from "./ratelimit";
import type { StatIndex, TradeStat } from "./stats";
import { buildStatIndex, parseStatsPayload } from "./stats";
import type { TradeQuery } from "./query";
import type { ExchangeOffer } from "./exchange";
import { parseExchange } from "./exchange";
import {
  itemMods,
  itemProperties,
  itemRequirements,
  itemSockets,
  listingStackSize,
  toItemText,
  tradeText,
  type ListingMod,
  type ListingSocket,
  type TradeItem,
} from "./itemText";

/** `HeadersInit` may be pairs or `Headers`, and spreading those copies indices, so normalise. */
function headersOf(init: HeadersInit | undefined): Record<string, string> {
  if (init === undefined) return {};
  if (Array.isArray(init)) return Object.fromEntries(init);
  if (init instanceof Headers) return Object.fromEntries(init.entries());
  return init;
}

/** GGG's developer docs ask for `OAuth {clientId}/{version} (contact: {contact})`. */
const DEFAULT_USER_AGENT = "OAuth exiletools/1.0.0 (contact: github.com/crimesh/exiletools)";

/** No-op default: the real app always passes a RateLimiter, tests pass a fake. */
const NULL_LIMITER: Limiter = {
  acquire: async () => {},
  delayMs: () => 0,
  penalize() {},
  observeHeader() {},
};

export interface ClientOptions {
  context: TradeContext;
  /** Search policy (5/10 s by default). */
  limiter?: Limiter;
  /** Fetch policy (12/4 s by default). GGG advertises them separately. */
  fetchLimiter?: Limiter;
  /** Falls back to `limiter`. */
  exchangeLimiter?: Limiter;
  userAgent?: string;
  fetchImpl?: typeof globalThis.fetch;
}

/** One entry of trade2's static data: a tradeable item, grouped by kind. */
export interface StaticEntry {
  id: string;
  name: string;
  image?: string;
  /** The group it came from: `Currency`, `Runes`, `Fragments`, … */
  group: string;
}

export interface Listing {
  id: string;
  price?: { amount: number; currency: string };
  itemName: string;
  baseType: string;
  ilvl?: number;
  corrupted: boolean;
  seller?: string;
  stash: { name?: string; x?: number; y?: number };
  whisper?: string;
  /** The listing's item as PoB item text, so it can be priced against the build. */
  itemText: string;
  /** `unique`, `rare`, `magic` or `normal`: the trade site colours a row by it. */
  rarity: string;
  icon?: string;
  /** Implicit then explicit mods, markup stripped, for the expanded row. */
  mods: ListingMod[];
  /** Armour, evasion, spirit, quality: the stats the base line does not carry. Often empty. */
  properties: string[];
  /** Runes and gems in the item. Empty for most listings. */
  sockets: ListingSocket[];
  /** `Level 16`, `31 Int`. Empty when the base has none. */
  requirements: string[];
  /** False for a unique whose mods are still hidden. Plain items are always identified. */
  identified: boolean;
  /** `stackSize` from the listing payload. Absent for gear, which is one item. */
  stackSize?: number;
}

export class TradeClient {
  private readonly context: TradeContext;
  private readonly limiter: Limiter;
  private readonly fetchLimiter: Limiter;
  private readonly exchangeLimiter: Limiter;
  private readonly userAgent: string;
  private readonly fetchImpl: typeof globalThis.fetch;
  private statCache: { index: StatIndex; fetchedAt: number } | undefined;
  private baseCache: { index: BaseIndex; fetchedAt: number } | undefined;

  constructor(options: ClientOptions) {
    this.context = options.context;
    this.limiter = options.limiter ?? NULL_LIMITER;
    this.fetchLimiter = options.fetchLimiter ?? this.limiter;
    this.exchangeLimiter = options.exchangeLimiter ?? this.limiter;
    this.userAgent = options.userAgent ?? DEFAULT_USER_AGENT;
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch;
  }

  /** What the two policies have left right now. Empty on a limiter that does not track. */
  budget(): { search: readonly WindowState[]; fetch: readonly WindowState[] } {
    return { search: this.limiter.state?.() ?? [], fetch: this.fetchLimiter.state?.() ?? [] };
  }

  /** Pull the shared counts first, so `budget()` shows the whole IP's spend, not this window's. */
  async syncBudget(): Promise<void> {
    const snapshot = await this.limiter.snapshot?.();
    if (snapshot === undefined) return;
    this.limiter.adopt?.(snapshot.search ?? []);
    this.fetchLimiter.adopt?.(snapshot.fetch ?? []);
  }

  private async request(
    url: string,
    init: RequestInit = {},
    limiter: Limiter = this.limiter,
  ): Promise<Response> {
    for (let attempt = 0; attempt < 3; attempt++) {
      await limiter.acquire();
      const res = await this.fetchImpl(url, {
        ...init,
        headers: { "User-Agent": this.userAgent, ...headersOf(init.headers) },
      });
      // The *state* header, not `x-rate-limit-ip` (that one is the policy/limits).
      limiter.observeHeader(res.headers.get("x-rate-limit-ip-state"));
      if (res.status === 429) {
        const retryAfter = Number(res.headers.get("retry-after") ?? "60");
        limiter.penalize(Number.isFinite(retryAfter) ? retryAfter : 60);
        continue;
      }
      if (res.status >= 500 && attempt < 2) continue;
      return res;
    }
    throw new Error(`trade request failed after retries: ${url}`);
  }

  async staticStats(): Promise<TradeStat[]> {
    const res = await this.request(staticDataUrl(this.context, "stats"));
    if (!res.ok) throw new Error(`stats: HTTP ${res.status}`);
    // grouped payload ({result:[{entries:[...]}]}): body.result alone yields groups, not stats.
    return parseStatsPayload(await res.json());
  }

  /** Static data is 855 KB and changes only on patch. Cache it for an hour. */
  async statIndex(maxAgeMs = 3600_000): Promise<StatIndex> {
    if (this.statCache && Date.now() - this.statCache.fetchedAt < maxAgeMs)
      return this.statCache.index;
    const index = buildStatIndex(await this.staticStats());
    this.statCache = { index, fetchedAt: Date.now() };
    return index;
  }

  /** Base types and unique names, so a paste's own base line is not trusted blindly. */
  async baseIndex(maxAgeMs = 3600_000): Promise<BaseIndex> {
    if (this.baseCache && Date.now() - this.baseCache.fetchedAt < maxAgeMs)
      return this.baseCache.index;
    const res = await this.request(staticDataUrl(this.context, "items"));
    if (!res.ok) throw new Error(`items: HTTP ${res.status}`);
    const index = buildBaseIndex(parseItemsPayload(await res.json()));
    this.baseCache = { index, fetchedAt: Date.now() };
    return index;
  }

  /** Never hardcoded, a stale league 404s every search. Challenge league first, Standard last,
   * so the first entry is the right default. */
  async leagues(): Promise<string[]> {
    const ids = await this.leagueList("");
    // The edge caches this for 4 h, and a body cached empty around a patch leaves a fresh install
    // with no league to pick. Ask again past the cache before believing the empty answer.
    return ids.length > 0 ? ids : this.leagueList(`?_=${Date.now()}`);
  }

  private async leagueList(query: string): Promise<string[]> {
    const res = await this.request(staticDataUrl(this.context, "leagues") + query);
    if (!res.ok) throw new Error(`leagues: HTTP ${res.status}`);
    const body = (await res.json()) as { result?: Array<{ id: string; realm: string }> };
    return (body.result ?? []).filter((entry) => entry.realm === REALM).map((entry) => entry.id);
  }

  /** Ids change with every patch, and the exchange feed only joins to icons through these names. */
  async staticEntries(): Promise<StaticEntry[]> {
    const res = await this.request(staticDataUrl(this.context, "static"));
    if (!res.ok) throw new Error(`static: HTTP ${res.status}`);
    const body = (await res.json()) as {
      result?: Array<{ id?: string; entries?: unknown[] }>;
    };
    return (body.result ?? []).flatMap((group) => {
      const name = group.id ?? "";
      return (group.entries ?? []).flatMap((raw) => {
        const entry = raw as { id?: unknown; text?: unknown; image?: unknown };
        if (typeof entry.id !== "string" || typeof entry.text !== "string") return [];
        return [
          {
            id: entry.id,
            name: entry.text,
            group: name,
            ...(typeof entry.image === "string"
              ? { image: assetUrl(this.context, entry.image) }
              : {}),
          },
        ];
      });
    });
  }

  async search(
    league: string,
    query: TradeQuery,
  ): Promise<{ id: string; result: string[]; total: number }> {
    const res = await this.request(searchUrl(this.context, league), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(query),
    });
    if (!res.ok) throw new Error(`search: HTTP ${res.status} ${await res.text()}`);
    const body = (await res.json()) as { id: string; result?: string[]; total?: number };
    return {
      id: body.id,
      result: body.result ?? [],
      total: body.total ?? body.result?.length ?? 0,
    };
  }

  async fetch(ids: readonly string[], queryId: string): Promise<Listing[]> {
    if (ids.length === 0) return [];
    const res = await this.request(
      fetchUrl(this.context, ids.slice(0, 10), queryId),
      {},
      this.fetchLimiter,
    );
    if (!res.ok) throw new Error(`fetch: HTTP ${res.status} ${await res.text()}`);
    const body = (await res.json()) as { result?: Array<Record<string, unknown>> };
    return (body.result ?? []).flatMap((entry) => {
      const listing = entry["listing"] as Record<string, unknown> | undefined;
      const item = entry["item"] as Record<string, unknown> | undefined;
      if (!listing || !item) return [];
      const price = listing["price"] as { amount: number; currency: string } | undefined;
      const whisper = typeof listing["whisper"] === "string" ? listing["whisper"] : undefined;
      const account = listing["account"] as { name?: string } | undefined;
      const stash =
        (listing["stash"] as { name?: string; x?: number; y?: number } | undefined) ?? {};
      const stack = listingStackSize(item as TradeItem);
      return [
        {
          id: tradeText(entry["id"]),
          ...(price === undefined ? {} : { price }),
          itemName: tradeText(item["name"]),
          baseType: tradeText(item["typeLine"]) || tradeText(item["baseType"]),
          ...(typeof item["ilvl"] === "number" ? { ilvl: item["ilvl"] } : {}),
          corrupted: Boolean(item["corrupted"]),
          ...(account?.name === undefined ? {} : { seller: account.name }),
          stash,
          ...(whisper === undefined ? {} : { whisper }),
          itemText: toItemText(item as TradeItem),
          rarity: (tradeText(item["rarity"]) || "normal").toLowerCase(),
          ...(typeof item["icon"] === "string" ? { icon: item["icon"] } : {}),
          mods: itemMods(item as TradeItem),
          properties: itemProperties(item as TradeItem),
          ...(stack === undefined ? {} : { stackSize: stack }),
          sockets: itemSockets(item as TradeItem),
          requirements: itemRequirements(item as TradeItem),
          identified: item["identified"] !== false,
        },
      ];
    });
  }

  /** Bulk exchange, flattened offers. `exchange` is what the seller receives, `item` what they
   * give, the reverse of the site's `have`/`want`. No `sort`: it does nothing and a rejected
   * query costs a rate-limit slot. */
  async exchange(
    league: string,
    have: readonly string[],
    want: readonly string[],
  ): Promise<ExchangeOffer[]> {
    const res = await this.request(
      exchangeUrl(this.context, league),
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          query: { status: { option: "online" }, have, want },
          engine: "new",
        }),
      },
      this.exchangeLimiter,
    );
    if (!res.ok) throw new Error(`exchange: HTTP ${res.status} ${await res.text()}`);
    return parseExchange(await res.json());
  }
}
