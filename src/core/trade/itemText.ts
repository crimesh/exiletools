/** Trade API item → item text the way the game prints it, so PoB can price a listing against the
 * build. Mirrors PoB's builder (`vendor/pob/src/Classes/TradeQueryRequests.lua:320-441`), plain
 * text with no `--------` (`vendor/pob/src/Classes/Item.lua:329`). */

export interface TradeMod {
  description?: unknown;
  domain?: unknown;
  flags?: unknown;
}

export interface TradeItem {
  name?: unknown;
  typeLine?: unknown;
  baseType?: unknown;
  rarity?: unknown;
  ilvl?: unknown;
  corrupted?: unknown;
  mirrored?: unknown;
  identified?: unknown;
  properties?: unknown;
  requirements?: unknown;
  sockets?: unknown;
  socketedItems?: unknown;
  implicitMods?: unknown;
  explicitMods?: unknown;
  enchantMods?: unknown;
  runeMods?: unknown;
  fracturedMods?: unknown;
  craftedMods?: unknown;
  desecratedMods?: unknown;
  /** Stackable listings carry the quantity, `1` for a single item. */
  stackSize?: unknown;
}

/** How many the listing is for. A missing or nonsense count is one item, never zero. */
export function listingStackSize(item: TradeItem): number | undefined {
  const size = Number(item.stackSize);
  if (!Number.isFinite(size) || size <= 0) return undefined;
  return Math.floor(size);
}

/** GGG ships mod text with markup: `[Corpse|Corpses]`, `<size:28>{Helmet}`. PoB strips it. */
function stripMarkup(text: string): string {
  return text
    .replace(/<[^>]+>\{([^}]+)\}/g, "$1")
    .replace(/\[[^|\]]+\|([^|\]]+)\]/g, "$1")
    .replace(/\[([^|\]]+)\]/g, "$1");
}

const SEPARATOR = "--------";

const RARITY: Record<string, string> = {
  normal: "Normal",
  magic: "Magic",
  rare: "Rare",
  unique: "Unique",
};

/** Trade JSON is untyped: only a string or a number is text, anything else is empty. */
export function tradeText(value: unknown): string {
  if (typeof value === "string") return value;
  return typeof value === "number" ? String(value) : "";
}

function lines(value: unknown): TradeMod[] {
  return Array.isArray(value) ? (value as TradeMod[]) : [];
}

function property(item: TradeItem, name: string): string | undefined {
  const props = Array.isArray(item.properties)
    ? (item.properties as Array<Record<string, unknown>>)
    : [];
  const found = props.find((p) => stripMarkup(tradeText(p["name"])) === name);
  const value = (found?.["values"] as Array<[unknown, unknown]> | undefined)?.[0]?.[0];
  return value === undefined ? undefined : tradeText(value);
}

function requirement(item: TradeItem, name: string): string | undefined {
  const reqs = Array.isArray(item.requirements)
    ? (item.requirements as Array<Record<string, unknown>>)
    : [];
  const found = reqs.find((r) => tradeText(r["name"]) === name);
  const value = (found?.["values"] as Array<[unknown, unknown]> | undefined)?.[0]?.[0];
  return value === undefined ? undefined : tradeText(value);
}

/** `{enchant}` and friends: PoB reads the tag, not a separate list, to place a mod. */
function tagged(mods: TradeMod[], tag: string): string[] {
  return mods.map((mod) => tag + stripMarkup(tradeText(mod.description)));
}

/** The listing's own stats (`Armour: 412`). A property with no value is a tag on the base line. */
export function itemProperties(item: TradeItem): string[] {
  const props = Array.isArray(item.properties)
    ? (item.properties as Array<Record<string, unknown>>)
    : [];
  return props.flatMap((prop) => {
    const name = stripMarkup(tradeText(prop["name"]));
    const values = prop["values"] as Array<[unknown, unknown]> | undefined;
    if (values === undefined || values.length === 0) return [];
    return [`${name}: ${values.map(([value]) => stripMarkup(tradeText(value))).join(", ")}`];
  });
}

/** A rune is a fixed modifier, a gem is a skill the item grants. */
export interface ListingSocket {
  name: string;
  kind: "gem" | "rune";
  icon?: string;
}

/** What is socketed in the item. Empty for most listings, and the detail view hides it then. */
export function itemSockets(item: TradeItem): ListingSocket[] {
  const socketed = Array.isArray(item.socketedItems)
    ? (item.socketedItems as Array<Record<string, unknown>>)
    : [];
  return socketed.flatMap((entry) => {
    // A blank socket has no name: the API still sends the entry, with an empty name and type.
    const name = stripMarkup(tradeText(entry["typeLine"])) || stripMarkup(tradeText(entry["name"]));
    if (name === "") return [];
    // A gem is `Gem` in frameTypeId and keeps its art in `gemSkill`, not in `icon`. A rune is
    // anything else socketed.
    const gem = entry["frameTypeId"] === "Gem";
    const icon =
      typeof entry["gemSkill"] === "string"
        ? entry["gemSkill"]
        : typeof entry["icon"] === "string"
          ? entry["icon"]
          : undefined;
    return [
      icon === undefined
        ? { name, kind: gem ? "gem" : "rune" }
        : { name, kind: gem ? "gem" : "rune", icon },
    ];
  });
}

/** `Level 16, 31 Int`: the item's own requirements, already formatted by the API. */
export function itemRequirements(item: TradeItem): string[] {
  const reqs = Array.isArray(item.requirements)
    ? (item.requirements as Array<Record<string, unknown>>)
    : [];
  return reqs.flatMap((req) => {
    const values = req["values"] as Array<[unknown, unknown]> | undefined;
    if (values === undefined || values.length === 0) return [];
    return [`${stripMarkup(tradeText(req["name"]))} ${stripMarkup(tradeText(values[0]?.[0]))}`];
  });
}

/** A listing's mod, split by which group it belongs to: an implicit is not rerollable. */
export interface ListingMod {
  text: string;
  type: "implicit" | "explicit";
}

/** The listing's mods as the trade site shows them, for a detail view. */
export function itemMods(item: TradeItem): ListingMod[] {
  const of = (mods: TradeMod[], type: ListingMod["type"]) =>
    mods.map((mod) => ({ text: stripMarkup(tradeText(mod.description)), type }));
  return [...of(lines(item.implicitMods), "implicit"), ...of(lines(item.explicitMods), "explicit")];
}

export function toItemText(item: TradeItem): string {
  // Sections print between `--------` lines, built in order and joined at the end.
  const sections: string[][] = [];
  const rarity =
    RARITY[tradeText(item.rarity).toLowerCase()] ?? (tradeText(item.rarity) || "Normal");
  const name = tradeText(item.name);
  // A normal item has no name line at all, and a magic item's whole name is its type line.
  sections.push([
    `Rarity: ${rarity}`,
    ...(name === "" || rarity === "Normal" ? [] : [name]),
    tradeText(item.typeLine) || tradeText(item.baseType),
  ]);

  const stats: string[] = [];
  for (const prop of ["Spirit", "Armour", "Evasion Rating", "Energy Shield"]) {
    const value = property(item, prop);
    if (value !== undefined) stats.push(`${prop}: ${value}`);
  }
  const quality = property(item, "Quality");
  // The API prints quality as "+20%", the parser wants the number.
  if (quality !== undefined) stats.push(`Quality: ${quality.replace(/[+%]/g, "")}`);
  const sockets = Array.isArray(item.sockets) ? item.sockets : [];
  if (sockets.length > 0) stats.push(`Sockets: ${sockets.map(() => "S").join(" ")}`);
  if (stats.length > 0) sections.push(stats);

  const level = requirement(item, "Level");
  const meta: string[] = [];
  if (level !== undefined) meta.push(`LevelReq: ${level}`);
  if (typeof item.ilvl === "number") meta.push(`Item Level: ${item.ilvl}`);
  if (meta.length > 0) sections.push(meta);

  const enchants = lines(item.enchantMods);
  const runes = lines(item.runeMods);
  const implicits = lines(item.implicitMods);
  const mods = [
    `Implicits: ${enchants.length + runes.length + implicits.length}`,
    ...tagged(enchants, "{enchant}"),
    ...tagged(runes, "{enchant}{rune}"),
    ...tagged(implicits, ""),
    // Tags tell PoB this is fractured or crafted, which changes the mod it treats as fixed.
    ...tagged(lines(item.fracturedMods), "{fractured}"),
    ...tagged(lines(item.desecratedMods), "{desecrated}"),
    ...tagged(lines(item.craftedMods), "{crafted}"),
    ...tagged(lines(item.explicitMods), ""),
  ];
  sections.push(mods);

  const flags = [
    ...(item.mirrored === true ? ["Mirrored"] : []),
    ...(item.corrupted === true ? ["Corrupted"] : []),
  ];
  if (flags.length > 0) sections.push(flags);

  return sections.map((section) => section.join("\n")).join(`\n${SEPARATOR}\n`);
}
