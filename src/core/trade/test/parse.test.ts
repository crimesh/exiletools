import { describe, expect, it } from "vite-plus/test";
import { parseItemText, stripTags } from "../parse";
import {
  ADVANCED_UNIQUE,
  BARE_UNIQUE,
  MAGIC_FLASK,
  NORMAL_BASE,
  RARE_RING,
  UNIQUE_BOOTS,
  WITH_SOCKETS_AND_ENCHANT,
} from "./fixtures/items";

describe("parseItemText", () => {
  it("reads the game's advanced copy, headers and roll ranges included", () => {
    // In the field, with advanced descriptions on, every line arrived as a
    // `{ Unique Modifier — Evasion }` header over `74(60-100)% increased Evasion Rating`, so the
    // overlay matched nothing and searched for a bare base.
    const item = parseItemText(ADVANCED_UNIQUE);
    expect(item.rarity).toBe("unique");
    expect(item.name).toBe("Briskwrap");
    expect(item.baseType).toBe("Rhoahide Coat");
    expect(item.itemLevel).toBe(73);
    // The headers are gone, the ranges are gone, and the flavour text is not a mod.
    expect(item.mods).toEqual([
      "74% increased Evasion Rating",
      "56% increased Flask Life Recovery rate",
      "42% increased Flask Mana Recovery rate",
      "+23 to Dexterity",
      "+30% to Cold Resistance",
      "Gain Deflection Rating equal to 28% of Evasion Rating",
    ]);
    // A unique's mods are explicit even though the header does not say "Prefix"/"Suffix".
    expect(item.modLines.every((mod) => mod.type === "explicit")).toBe(true);
  });

  it("parses a rare ring", () => {
    const item = parseItemText(RARE_RING);
    expect(item.rarity).toBe("rare");
    expect(item.name).toBe("Doom Coil");
    expect(item.baseType).toBe("Sapphire Ring");
    expect(item.itemClass).toBe("Rings");
    expect(item.itemLevel).toBe(68);
    expect(item.corrupted).toBe(true);
    // implicit block plus four explicit mods. The implicit is kept, tag stripped.
    expect(item.mods).toHaveLength(5);
    expect(item.mods[0]).toBe("+22% to Cold Resistance");
    expect(item.mods[1]).toBe("Adds 4 to 9 Physical Damage to Attacks");
    expect(item.requirements).toEqual({ Level: "45" });
  });

  it("keeps implicit mods but strips their tag", () => {
    const item = parseItemText(RARE_RING);
    expect(item.mods).toContain("+22% to Cold Resistance");
    expect(item.mods.some((m) => m.includes("(implicit)"))).toBe(false);
  });

  it("records the origin of each mod line", () => {
    const item = parseItemText(WITH_SOCKETS_AND_ENCHANT);
    expect(item.modLines).toEqual([
      { text: "+42 to maximum Energy Shield", type: "implicit" },
      { text: "+15% to Fire Resistance", type: "enchant" },
      { text: "+88 to maximum Life", type: undefined },
      { text: "+39% to Lightning Resistance", type: undefined },
    ]);
    // `mods` must stay the plain text of `modLines`, never a second source of truth.
    expect(item.mods).toEqual(item.modLines.map((mod) => mod.text));
  });

  it("infers implicit from position when the game printed no tag", () => {
    // The game's own copy has no "(implicit)", implicits are the first mod block.
    const untagged = `Item Class: Rings
Rarity: Rare
Doom Coil
Sapphire Ring
--------
Item Level: 68
--------
+22% to Cold Resistance
--------
+18 to maximum Life
+31% to Fire Resistance
`;
    const item = parseItemText(untagged);
    // Untagged lines stay undefined. The query resolves those by type priority, explicit first.
    expect(item.modLines.map((mod) => mod.type)).toEqual(["implicit", undefined, undefined]);
  });

  it("parses a unique with quality and attribute requirements", () => {
    const item = parseItemText(UNIQUE_BOOTS);
    expect(item.rarity).toBe("unique");
    expect(item.name).toBe("Wanderlust");
    expect(item.baseType).toBe("Wrapped Sandals");
    expect(item.quality).toBe(20);
    expect(item.properties["Evasion Rating"]).toBe("214 (augmented)");
    expect(item.requirements).toEqual({ Level: "60", Dex: "42" });
  });

  it("parses a normal base with no name line", () => {
    const item = parseItemText(NORMAL_BASE);
    expect(item.rarity).toBe("normal");
    expect(item.name).toBeUndefined();
    expect(item.baseType).toBe("Heavy Belt");
    expect(item.mods).toEqual([]);
  });

  it("parses a magic item (single name line)", () => {
    const item = parseItemText(MAGIC_FLASK);
    expect(item.rarity).toBe("magic");
    expect(item.quality).toBe(15);
    expect(item.itemClass).toBe("Life Flasks");
  });

  it("groups mods into the blocks the game used", () => {
    const item = parseItemText(WITH_SOCKETS_AND_ENCHANT);
    expect(item.modBlocks).toHaveLength(2);
    expect(item.modBlocks[0]).toEqual(["+42 to maximum Energy Shield"]);
    expect(item.modBlocks[1]).toEqual([
      "+15% to Fire Resistance",
      "+88 to maximum Life",
      "+39% to Lightning Resistance",
    ]);
    expect(item.sockets).toBe("S S S R");
  });

  it("throws on empty input", () => {
    expect(() => parseItemText("   ")).toThrow(/empty/);
  });

  it("stripTags removes every annotation the game adds", () => {
    expect(stripTags("+10 to Strength (crafted)")).toBe("+10 to Strength");
    expect(stripTags("Adds 1 to 2 Fire Damage (fractured)")).toBe("Adds 1 to 2 Fire Damage");
    expect(stripTags("+5 to all Attributes")).toBe("+5 to all Attributes");
  });
});

describe("bare paste, as copied from a trade site", () => {
  it("reads an item with no Item Class, no separators and one-line requirements", () => {
    const item = parseItemText(BARE_UNIQUE);
    expect(item.itemClass).toBeUndefined();
    expect(item.name).toBe("Enezun's Charge");
    expect(item.baseType).toBe("Volatile Wand");
    expect(item.itemLevel).toBe(75);
    expect(item.requirements).toEqual({ Requires: "Level 16, 31 Int" });
    expect(item.properties["Grants Skill"]).toBe("Level 17 Volatile Dead");
    expect(item.mods).toEqual([
      "83% increased Spell Damage",
      "36% increased Critical Hit Chance for Spells",
      "Gain 13 Mana per enemy killed",
      "22% chance to not destroy Corpses when Consuming Corpses",
    ]);
    expect(item.corrupted).toBe(false);
  });

  it("handles a rarity-prefixed bare paste without eating the item level", () => {
    const item = parseItemText(`Rarity: Unique
Enezun's Charge
Volatile Wand
Item Level: 75
83% increased Spell Damage`);
    expect(item.rarity).toBe("unique");
    expect(item.name).toBe("Enezun's Charge");
    expect(item.baseType).toBe("Volatile Wand");
    expect(item.itemLevel).toBe(75);
    expect(item.mods).toEqual(["83% increased Spell Damage"]);
  });

  it("still identifies a base when the paste is only a name", () => {
    const item = parseItemText("Heavy Belt");
    expect(item.baseType).toBe("Heavy Belt");
    expect(item.mods).toEqual([]);
  });
});
