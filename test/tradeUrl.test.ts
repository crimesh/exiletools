import { describe, expect, it } from "vite-plus/test";
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { statDiffs } from "../src/lib/compare";
import { checkTradeUrl, searchClipboard } from "../src/lib/trade";
import { EngineSupervisor } from "../src/core/pob";
import type { Listing, TradeClient } from "../src/core/trade";

/**
 * trade2 integration: a pasted search URL becomes listings, a listing becomes a build diff.
 * The URL below is real, so the decode is exercised on the shape GGG actually emits.
 */
const SEARCH_URL =
  "https://www.pathofexile.com/trade2/search/poe2/Forbidden%20Rites/H4sIAAAAAAAAE52Rz07DMAzGX2XyhUs0LW3XrLkiXgEOaKpC44G1LK2StAKivjvygNETh_oU__l9jj5niMmkMYLO0A-Jeg8aInZjMC8OYRbgzQVBw4PHz9Hfxc39mwmvCALSx8CNx96ZRA43T8ZbEFe9CPo5_w58l0_kEgZuHGeRF2kGsrzzTM5tpx-x1qJhajJuRNB5FmAp8pcs6JNxEVnkCuL74KijtOXFbdGoqpJKVs0aWpWq2R3qol4Dy7I-FEpKJdfQTb1vZCmL8n_4ePOdbeX05mSGFIzFdlFYPIdAHWv-XdnSRJ4PeSEPer-bOb4ADT-0zRACAAA";

function fakeTrade() {
  const calls: Array<{ kind: "search" | "fetch"; league?: string; ids?: readonly string[] }> = [];
  const trade = {
    async search(league: string) {
      calls.push({ kind: "search", league });
      return { id: "query-1", result: ["a", "b"], total: 42 };
    },
    async fetch(ids: readonly string[], _queryId: string): Promise<Listing[]> {
      calls.push({ kind: "fetch", ids });
      return [
        {
          id: "a",
          itemName: "Doom Coil",
          baseType: "Sapphire Ring",
          rarity: "rare",
          mods: [{ text: "+80 to maximum Life", type: "explicit" }],
          itemText:
            "Rarity: Rare\nDoom Coil\nSapphire Ring\n--------\nItem Level: 68\n--------\n+80 to maximum Life\n",
          corrupted: false,
          stash: {},
          properties: [],
          sockets: [],
          requirements: [],
          identified: true,
        },
      ];
    },
  };
  // The index endpoints are never reached by a pasted URL. These tests must not need them.
  return {
    calls,
    trade: trade as unknown as Pick<TradeClient, "baseIndex" | "fetch" | "search" | "statIndex">,
  };
}

describe("pasted trade site URL", () => {
  it("searches the URL’s own league and fetches its first page", async () => {
    const { calls, trade } = fakeTrade();
    const result = await checkTradeUrl(SEARCH_URL, trade);

    expect(calls[0]).toEqual({ kind: "search", league: "Forbidden Rites" });
    expect(calls[1]?.ids).toEqual(["a", "b"]);
    expect(result).toMatchObject({ league: "Forbidden Rites", total: 42, queryId: "query-1" });
    expect(result.listings).toHaveLength(1);
  });

  it("goes through the clipboard entry point without a league picked", async () => {
    // The overlay prices a pasted URL with no item and no league picked, since the URL has both.
    // This is the branch that decides it: a URL never reaches the item path.
    const { trade } = fakeTrade();
    const result = await searchClipboard(
      SEARCH_URL,
      undefined,
      // Only the item branch reads these, and it must not be entered.
      { ignore: [] },
      trade,
    );
    expect(result.league).toBe("Forbidden Rites");
    expect(result.item).toBeUndefined();
    expect(result.plan).toBeUndefined();
    expect(result.total).toBe(42);
  });

  it("names the search from its own query, so a URL can sit in the history", async () => {
    // A URL paste has no item name. Without a label the history row reads "unknown item" and
    // two different searches look the same.
    const { trade } = fakeTrade();
    const result = await checkTradeUrl(SEARCH_URL, trade);
    expect(result.label.trim()).not.toBe("");
    expect(result.label).not.toBe("unknown item");
  });

  it("rejects a link that is not a search, instead of searching for nothing", async () => {
    const { trade } = fakeTrade();
    await expect(
      checkTradeUrl("https://www.pathofexile.com/trade2/exchange/Standard", trade),
    ).rejects.toThrow(/not a trade2 search URL/);
  });
});

/** Only runs where the vendored engine boots: the point is that PoB reads the built text. */
function hasLuajit(): boolean {
  try {
    execFileSync("luajit", ["-v"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

describe.skipIf(!hasLuajit())("a listing compared against the build", () => {
  // compareAgainstBuild goes through the Tauri bridge, so this drives the same supervisor calls
  // and checks the half that can break silently: PoB reading the text.
  it("equips the listing’s own item text and the engine numbers move", async () => {
    const payload = JSON.parse(
      readFileSync(
        new URL("../src/core/trade/test/fixtures/api/fetch.volatile-wand.json", import.meta.url),
        "utf8",
      ),
    ) as { result: Array<{ item: Record<string, unknown> }> };
    const { toItemText } = await import("../src/core/trade");
    const engine = new EngineSupervisor();
    await engine.start();
    try {
      // The real payload proves the unique is recognised by name and slot.
      const unique = await engine.setItem(toItemText(payload.result[0]?.item ?? {}));
      expect(unique.slot).toBe("Weapon 1");
      expect(unique.name).toBe("Enezun's Charge");
      expect(unique.rarity).toBe("UNIQUE");

      // And a listing whose mods the build cares about moves a stat the UI shows.
      const before = await engine.stats();
      const equipped = await engine.setItem(
        toItemText({
          rarity: "Rare",
          name: "Doom Coil",
          typeLine: "Sapphire Ring",
          ilvl: 68,
          explicitMods: [{ description: "+80 to maximum [Life|Life]" }],
        }),
      );
      expect(equipped.slot).toBe("Ring 1");
      expect(statDiffs(before, equipped.stats).map((d) => d.key)).toContain("Life");
    } finally {
      await engine.stop();
    }
  }, 120_000);
});
