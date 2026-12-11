import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vite-plus/test";
import { TradeClient } from "../client";
import { RateLimiter, TRADE_LIMITS, type Limiter } from "../ratelimit";
import { normalizeStatText } from "../stats";
import { defaultContext } from "..";

/** Recorded live from GET /api/trade2/data/stats on 2026-11-25 (trimmed per group). */
const STATS_FIXTURE = JSON.parse(
  readFileSync(fileURLToPath(new URL("./fixtures/api/stats.sample.json", import.meta.url)), "utf8"),
) as unknown;

function fakeFetch(
  responses: Array<{ body: unknown; status?: number; headers?: Record<string, string> }>,
) {
  const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
  const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: url instanceof Request ? url.url : String(url), init });
    const next = responses.shift();
    if (!next) throw new Error("unexpected request");
    return new Response(JSON.stringify(next.body), {
      status: next.status ?? 200,
      headers: { "content-type": "application/json", ...next.headers },
    });
  }) as typeof globalThis.fetch;
  return { fetchImpl, calls };
}

const noLimiter = new RateLimiter([], () => 0);

function fixture(name: string): unknown {
  return JSON.parse(
    readFileSync(fileURLToPath(new URL(`./fixtures/api/${name}`, import.meta.url)), "utf8"),
  );
}

describe("TradeClient", () => {
  it("flattens the grouped stats payload into real stats", async () => {
    const { fetchImpl, calls } = fakeFetch([{ body: STATS_FIXTURE }]);
    const client = new TradeClient({ context: defaultContext(), fetchImpl, limiter: noLimiter });

    const index = await client.statIndex();
    expect(calls[0]?.url).toContain("/data/stats");

    // Every entry must be a stat, never a group: a group would expose `entries`.
    const all = [...index.byText.values()].flat();
    expect(all.length).toBeGreaterThan(10);
    expect(all.every((s) => typeof s.id === "string" && !("entries" in s))).toBe(true);
    // The unsigned wording is the key, so item text with a sign resolves.
    const key = normalizeStatText("+18 to maximum Life");
    expect(index.byText.get(key)?.[0]?.id).toBe("explicit.stat_3299347043");
  });

  it("serves a second statIndex call from cache", async () => {
    const { fetchImpl, calls } = fakeFetch([{ body: STATS_FIXTURE }]);
    const client = new TradeClient({ context: defaultContext(), fetchImpl, limiter: noLimiter });
    await client.statIndex();
    await client.statIndex();
    expect(calls).toHaveLength(1);
  });

  it("reads base types and unique names from the items payload, once", async () => {
    const items = {
      result: [
        {
          id: "armour",
          entries: [
            { type: "Wrapped Sandals" },
            {
              type: "Wrapped Sandals",
              name: "Wanderlust",
              text: "Wanderlust Wrapped Sandals",
              flags: { unique: true },
            },
          ],
        },
      ],
    };
    const { fetchImpl, calls } = fakeFetch([{ body: items }]);
    const client = new TradeClient({ context: defaultContext(), fetchImpl, limiter: noLimiter });
    const index = await client.baseIndex();
    await client.baseIndex();
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toContain("/data/items");
    expect(index.known.has("Wrapped Sandals")).toBe(true);
    expect(index.uniques.get("Wanderlust")).toEqual(["Wrapped Sandals"]);
  });

  it("flattens exchange offers and uses its own limiter budget", async () => {
    const { fetchImpl, calls } = fakeFetch([{ body: fixture("exchange.divine-chaos.json") }]);
    const client = new TradeClient({ context: defaultContext(), fetchImpl, limiter: noLimiter });
    const offers = await client.exchange("Runes of Aldur", ["divine"], ["chaos"]);

    expect(calls[0]?.url).toContain("/exchange/poe2/Runes%20of%20Aldur");
    const body = calls[0]?.init?.body;
    expect(JSON.parse(typeof body === "string" ? body : "{}")).toMatchObject({
      query: { have: ["divine"], want: ["chaos"], status: { option: "online" } },
      engine: "new",
    });
    // The array-vs-object mistake used to make this silently empty.
    expect(offers).toHaveLength(1);
    expect(offers[0]?.get.amount).toBe(9);
  });

  it("reads ids, names and icons from static data, skipping separators", async () => {
    const { fetchImpl, calls } = fakeFetch([{ body: fixture("static.currency.sample.json") }]);
    const client = new TradeClient({ context: defaultContext(), fetchImpl, limiter: noLimiter });
    const currencies = await client.staticEntries();

    expect(calls[0]?.url).toContain("/data/static");
    expect(currencies.length).toBeGreaterThan(30);
    expect(currencies.find((c) => c.id === "divine")?.name).toBe("Divine Orb");
    // The group is what the economy screen's category tabs filter on.
    expect(currencies.every((c) => c.group === "Currency")).toBe(true);
    // `sep` entries are section headings, not currencies.
    expect(currencies.some((c) => c.id === "sep")).toBe(false);
    // Icons are relative `/gen/image/...` paths and must become absolute, or the <img> 404s.
    expect(
      currencies.every(
        (c) => c.image === undefined || c.image.startsWith("https://www.pathofexile.com/"),
      ),
    ).toBe(true);
  });

  it("posts the query and returns the search id with results", async () => {
    const { fetchImpl, calls } = fakeFetch([
      { body: { id: "abc123", total: 2, result: ["one", "two"] } },
    ]);
    const client = new TradeClient({ context: defaultContext(), fetchImpl, limiter: noLimiter });
    const plan = await client.search("Standard", {
      query: { status: { option: "online" }, stats: [{ type: "and", filters: [] }] },
      sort: { price: "asc" },
    });
    expect(plan.id).toBe("abc123");
    expect(plan.result).toEqual(["one", "two"]);
    expect(calls[0]?.init?.method).toBe("POST");
    expect(calls[0]?.url).toContain("/search/poe2/Standard");
    const headers = calls[0]?.init?.headers as Record<string, string> | undefined;
    expect(headers?.["User-Agent"]).toContain("exiletools");
  });

  it("maps a fetch payload into listings, tolerating missing fields", async () => {
    const { fetchImpl } = fakeFetch([
      {
        body: {
          result: [
            {
              id: "one",
              item: { name: "Doom Coil", typeLine: "Sapphire Ring", ilvl: 68, corrupted: true },
              listing: {
                price: { amount: 12, currency: "exalted" },
                account: { name: "seller#1234" },
                stash: { name: "dump", x: 3, y: 7 },
                whisper: "@seller Hi, I would like to buy",
              },
            },
            // A sold/removed listing comes back as an entry with no listing.
            { id: "gone" },
          ],
        },
      },
    ]);
    const client = new TradeClient({ context: defaultContext(), fetchImpl, limiter: noLimiter });
    const listings = await client.fetch(["one", "gone"], "q1");
    expect(listings).toHaveLength(1);
    expect(listings[0]).toEqual({
      id: "one",
      price: { amount: 12, currency: "exalted" },
      itemName: "Doom Coil",
      baseType: "Sapphire Ring",
      ilvl: 68,
      corrupted: true,
      seller: "seller#1234",
      stash: { name: "dump", x: 3, y: 7 },
      whisper: "@seller Hi, I would like to buy",
      // Priceable as clipboard text without a second round trip to the item API.
      itemText: expect.stringContaining("Item Level: 68"),
      // The payload carries no rarity and no mods, so both have to default rather than throw.
      rarity: "normal",
      mods: [],
      properties: [],
      sockets: [],
      requirements: [],
      // Absent from the payload means identified: only an unlisted unique is not.
      identified: true,
    });
    expect(listings[0]?.itemText).toContain("Item Level: 68");
  });

  it("keeps a stack size and leaves gear without one", async () => {
    const { fetchImpl } = fakeFetch([
      {
        body: {
          result: [
            {
              id: "stack",
              listing: { price: { amount: 400, currency: "exalted" } },
              item: { name: "", typeLine: "Exalted Orb", stackSize: 20 },
            },
            {
              id: "gear",
              listing: { price: { amount: 2, currency: "exalted" } },
              item: { name: "Doom Coil", typeLine: "Sapphire Ring" },
            },
          ],
        },
      },
    ]);
    const client = new TradeClient({ context: defaultContext(), fetchImpl, limiter: noLimiter });
    const [stack, gear] = await client.fetch(["stack", "gear"], "q1");
    expect(stack?.stackSize).toBe(20);
    expect(gear?.stackSize).toBeUndefined();
  });

  it("retries once on 429 and honours Retry-After", async () => {
    const observed: Array<string | null> = [];
    const limiter: Limiter & { penalty: number } = {
      penalty: 0,
      async acquire() {},
      delayMs: () => 0,
      penalize(seconds: number) {
        this.penalty = seconds;
      },
      observeHeader(header: string | null) {
        observed.push(header);
      },
    };
    const { fetchImpl, calls } = fakeFetch([
      {
        body: { error: { code: 3 } },
        status: 429,
        headers: {
          "retry-after": "42",
          "x-rate-limit-ip-state": "5:10:42,1:60:0,2:300:0,2:21600:0",
        },
      },
      { body: { id: "ok", total: 0, result: [] } },
    ]);
    const client = new TradeClient({ context: defaultContext(), fetchImpl, limiter });
    const result = await client.search("Standard", {
      query: { status: { option: "online" }, stats: [{ type: "and", filters: [] }] },
      sort: { price: "asc" },
    });
    expect(result.id).toBe("ok");
    expect(limiter.penalty).toBe(42);
    expect(calls).toHaveLength(2);
    // The client must feed the *state* header to the limiter, not the policy header.
    expect(observed).toEqual(["5:10:42,1:60:0,2:300:0,2:21600:0", null]);
  });

  it("surfaces a hard failure instead of looping forever", async () => {
    const { fetchImpl } = fakeFetch([{ body: { error: "nope" }, status: 400 }]);
    const client = new TradeClient({ context: defaultContext(), fetchImpl, limiter: noLimiter });
    await expect(
      client.search("Standard", {
        query: { status: { option: "online" }, stats: [{ type: "and", filters: [] }] },
        sort: { price: "asc" },
      }),
    ).rejects.toThrow(/search: HTTP 400/);
  });

  it("asks again past the edge cache when the league list comes back empty", async () => {
    // Observed 2026-12-11: pathofexile.com served {"result":[]} from cache while the origin
    // listed the new league, so a fresh install had no league to pick.
    const { fetchImpl, calls } = fakeFetch([
      { body: { result: [] } },
      { body: { result: [{ id: "Conquerors of Wraeclast", realm: "poe2" }] } },
    ]);
    const client = new TradeClient({ context: defaultContext(), fetchImpl, limiter: noLimiter });
    expect(await client.leagues()).toEqual(["Conquerors of Wraeclast"]);
    expect(calls).toHaveLength(2);
    expect(calls[1]?.url).toMatch(/\/data\/leagues\?_=\d+/);
  });

  it("does not ask twice when the league list is there", async () => {
    const { fetchImpl, calls } = fakeFetch([
      { body: { result: [{ id: "Standard", realm: "poe2" }] } },
    ]);
    const client = new TradeClient({ context: defaultContext(), fetchImpl, limiter: noLimiter });
    expect(await client.leagues()).toEqual(["Standard"]);
    expect(calls).toHaveLength(1);
  });

  it("skips the network entirely when fetching zero ids", async () => {
    const { fetchImpl, calls } = fakeFetch([]);
    const client = new TradeClient({ context: defaultContext(), fetchImpl, limiter: noLimiter });
    expect(await client.fetch([], "q1")).toEqual([]);
    expect(calls).toHaveLength(0);
  });
});

describe("TRADE_LIMITS", () => {
  it("is ordered tightest-window-first for the shortest wait", () => {
    const seconds = TRADE_LIMITS.map((w) => w.seconds);
    expect(seconds).toEqual(seconds.toSorted((a, b) => a - b));
  });
});
