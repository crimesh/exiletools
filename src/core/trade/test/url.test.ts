import { describe, expect, it } from "vite-plus/test";
import { decodeSearchId, parseSearchUrl, searchUrlTarget } from "../url";
import { itemMods, itemProperties, itemRequirements, itemSockets, toItemText } from "../itemText";
import { parseItemText } from "../parse";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/** Copied from the live trade site, 2026-11-27. The id is the whole query, gzipped. */
const SEARCH_URL =
  "https://www.pathofexile.com/trade2/search/poe2/Forbidden%20Rites/H4sIAAAAAAAAE52Rz07DMAzGX2XyhUs0LW3XrLkiXgEOaKpC44G1LK2StAKivjvygNETh_oU__l9jj5niMmkMYLO0A-Jeg8aInZjMC8OYRbgzQVBw4PHz9Hfxc39mwmvCALSx8CNx96ZRA43T8ZbEFe9CPo5_w58l0_kEgZuHGeRF2kGsrzzTM5tpx-x1qJhajJuRNB5FmAp8pcs6JNxEVnkCuL74KijtOXFbdGoqpJKVs0aWpWq2R3qol4Dy7I-FEpKJdfQTb1vZCmL8n_4ePOdbeX05mSGFIzFdlFYPIdAHWv-XdnSRJ4PeSEPer-bOb4ADT-0zRACAAA";
const ID = SEARCH_URL.split("/").pop() ?? "";

describe("trade site URLs", () => {
  it("reads the league and id out of any host and league spelling", () => {
    expect(searchUrlTarget(SEARCH_URL)).toEqual({ league: "Forbidden Rites", id: ID });
    expect(
      searchUrlTarget(`https://de.pathofexile.com/trade2/search/poe2/Standard/${ID}?ignored=1`),
    ).toEqual({
      league: "Standard",
      id: ID,
    });
    expect(searchUrlTarget("https://example.com/items")).toBeUndefined();
  });

  it("decodes the id into the query the site would post", async () => {
    const query = await decodeSearchId(ID);
    expect(query.type).toBe("Volatile Wand");
    expect(query.name).toBe("Enezun's Charge");
    expect(query.stats?.[1]?.filters).toHaveLength(5);
    expect(query.filters?.["trade_filters"]).toMatchObject({
      filters: { price: { min: 50, option: "divine" } },
    });
  });

  it("wraps a decoded query so the search API accepts it", async () => {
    const { league, query } = await parseSearchUrl(SEARCH_URL);
    expect(league).toBe("Forbidden Rites");
    expect(query.sort).toEqual({ price: "asc" });
    expect(query.query.type).toBe("Volatile Wand");
  });

  it("rejects a URL that is not a search", async () => {
    await expect(
      parseSearchUrl("https://www.pathofexile.com/trade2/exchange/Standard"),
    ).rejects.toThrow(/not a trade2/);
  });
});

describe("toItemText", () => {
  const payload = JSON.parse(
    readFileSync(
      fileURLToPath(new URL("./fixtures/api/fetch.volatile-wand.json", import.meta.url)),
      "utf8",
    ),
  ) as { result: Array<{ item: Record<string, unknown> }> };

  it("rebuilds a listing as item text PoB and the parser both read", () => {
    const item = payload.result[0]?.item ?? {};
    const text = toItemText(item);

    expect(text.split("\n").slice(0, 3)).toEqual([
      "Rarity: Unique",
      "Enezun's Charge",
      "Volatile Wand",
    ]);
    // Markup is gone, the wording PoB matches on is not.
    expect(text).toContain("83% increased Spell Damage");
    expect(text).toContain("36% increased Critical Hit Chance for Spells");
    expect(text).toContain("Corrupted");
    expect(text).not.toMatch(/[[\]<>]/);

    const parsed = parseItemText(text);
    expect(parsed.rarity).toBe("unique");
    expect(parsed.baseType).toBe("Volatile Wand");
    expect(parsed.itemLevel).toBe(75);
    expect(parsed.corrupted).toBe(true);
    expect(parsed.mods).toContain("Gain 13 Mana per enemy killed");
  });

  it("lists the mods for a detail view with the markup stripped", () => {
    const item = payload.result[0]?.item ?? {};
    const mods = itemMods(item);
    expect(mods[0]).toEqual({ text: "83% increased Spell Damage", type: "explicit" });
    expect(mods.map((mod) => mod.text)).toContain("36% increased Critical Hit Chance for Spells");
  });

  it("reads a property that has a value and skips a bare tag", () => {
    // `[Wand]` is a tag with no value: the base line already says what the item is.
    expect(itemProperties(payload.result[0]?.item ?? {})).toEqual([]);
    expect(
      itemProperties({
        properties: [
          { name: "Armour", values: [["412", 0]] },
          { name: "Quality", values: [["+20%", 1]] },
          { name: "[Wand]", values: [] },
        ],
      }),
    ).toEqual(["Armour: 412", "Quality: +20%"]);
  });

  it("sorts socketed contents into gems and runes, ignoring blank sockets", () => {
    // The live payload's wand has one socketed gem (frameTypeId Gem) and four blank entries.
    expect(itemSockets(payload.result[0]?.item ?? {})).toEqual([
      {
        name: "Volatile Dead",
        kind: "gem",
        icon: expect.stringContaining("VolatileDeadWeaponSkill"),
      },
    ]);
    expect(
      itemSockets({
        socketedItems: [{ typeLine: "Iron Rune", frameTypeId: "Rune", icon: "x.png" }],
      }),
    ).toEqual([{ name: "Iron Rune", kind: "rune", icon: "x.png" }]);
    expect(itemSockets({ socketedItems: [{ typeLine: "", name: "" }] })).toEqual([]);
  });

  it("reads the item requirements as the API prints them", () => {
    expect(itemRequirements(payload.result[0]?.item ?? {})).toEqual(["Level 16", "Int 31"]);
    expect(itemRequirements({})).toEqual([]);
  });

  it("counts implicits so the parser files the rest as explicit", () => {
    const text = toItemText({
      rarity: "Rare",
      name: "Doom Coil",
      typeLine: "Sapphire Ring",
      ilvl: 80,
      implicitMods: [{ description: "+22% to Cold Resistance" }],
      explicitMods: [{ description: "+85 to maximum Life" }],
    });
    expect(text).toContain("Implicits: 1");
    const parsed = parseItemText(text);
    expect(parsed.modLines).toEqual([
      { text: "+22% to Cold Resistance", type: "implicit" },
      { text: "+85 to maximum Life", type: "explicit" },
    ]);
  });
});
