/** Item text from the game: lines with `--------` separators. Keep the block structure instead of
 * guessing implicit vs explicit, a wrong guess breaks filters silently. */

export type Rarity = "normal" | "magic" | "rare" | "unique" | "unknown";

/** Exactly the `type` field of /api/trade2/data/stats. Several types share wording, and the wrong
 * one matches nothing. */
export type ModType =
  | "explicit"
  | "implicit"
  | "fractured"
  | "crafted"
  | "enchant"
  | "rune"
  | "desecrated";

/** Copy text says `(augment)`, the stats API files both under `rune`. */
const TAG_TO_TYPE: Record<string, ModType> = {
  implicit: "implicit",
  explicit: "explicit",
  crafted: "crafted",
  enchant: "enchant",
  fractured: "fractured",
  rune: "rune",
  augment: "rune",
  desecrated: "desecrated",
};

export interface ModLine {
  text: string;
  /** Undefined when the game printed no tag (the usual case for explicit mods). */
  type: ModType | undefined;
  /** The tier's own roll bounds, when the paste states them (advanced item descriptions). */
  bounds?: { min: number; max: number };
  /** The mod's tier, when the paste states it: `{ Prefix Modifier "Vaporous" (Tier: 3) ... }`. */
  tier?: number;
}

export interface ParsedItem {
  itemClass: string | undefined;
  rarity: Rarity;
  /** Magic/rare/unique name, e.g. "Doom Coil". Absent for normal items. */
  name: string | undefined;
  /** "Sapphire Ring". Always present when the text is a real item. */
  baseType: string;
  itemLevel: number | undefined;
  quality: number | undefined;
  /** e.g. { Armour: '123', "Evasion Rating": '45' } */
  properties: Record<string, string>;
  /** e.g. { Level: '20', Str: '14' } */
  requirements: Record<string, string>;
  /** Raw mod lines, in item order, with trailing tags like "(implicit)" stripped. */
  mods: string[];
  /** `mods` plus each line's origin, `mods` is the text of these. */
  modLines: ModLine[];
  /** Same content grouped as the game grouped it. */
  modBlocks: string[][];
  sockets: string | undefined;
  corrupted: boolean;
  mirrored: boolean;
  unidentified: boolean;
}

const SEPARATOR = /^-{3,}$/;

/** Advanced pastes wrap every mod in a header, `{ Prefix Modifier "Scorching" (Tier: 5) }`. */
const MOD_HEADER = /^\{.*\}$/;

/** Most specific first, `Fractured Prefix Modifier` contains `Prefix Modifier`. */
const HEADER_TYPES: Array<[RegExp, ModType]> = [
  [/fractured/i, "fractured"],
  [/desecrated/i, "desecrated"],
  [/crafted/i, "crafted"],
  [/corruption enhancement|enhancement\b/i, "enchant"],
  [/implicit modifier/i, "implicit"],
  [/vaal unique modifier|unique modifier/i, "explicit"],
  [/prefix modifier|suffix modifier/i, "explicit"],
];

/** Uniques carry no tier. */
const TIER = /\(Tier: (\d+)\)/;

/** `74(60-100)%` carries the rolled value and the tier's bounds. */
const ROLL_RANGE = /(\d)\(\s*(-?[\d.]+)\s*-\s*(-?[\d.]+)\s*\)/g;

/** `74(60-100)%` → `74%`. Leaving the range in makes the text match nothing. */
function stripRollRanges(line: string): string {
  return line.replace(ROLL_RANGE, "$1");
}

/** Only when the line has one number to slide, "Adds 27 to 36" has a range per number. */
function rollRange(line: string): { min: number; max: number } | undefined {
  const ranges = [...line.matchAll(ROLL_RANGE)];
  if (ranges.length !== 1) return undefined;
  const numbers = line.replace(ROLL_RANGE, "$1").match(/[+\-−–]?(?:\d+(?:\.\d+)?|\.\d+)/g) ?? [];
  if (numbers.length !== 1) return undefined;
  return { min: Number(ranges[0]?.[2]), max: Number(ranges[0]?.[3]) };
}
const RARITY_MAP: Record<string, Rarity> = {
  normal: "normal",
  magic: "magic",
  rare: "rare",
  unique: "unique",
  relic: "unique",
};
const TAG_SUFFIX =
  /\s*\((implicit|explicit|crafted|enchant|rune|fractured|scourge|veiled|augment|desecrated)\)\s*$/i;

/** Unknown-but-present tags (scourge, veiled) are undefined. */
function modTypeOf(line: string): ModType | undefined {
  const tag = TAG_SUFFIX.exec(line)?.[1]?.toLowerCase();
  return tag === undefined ? undefined : TAG_TO_TYPE[tag];
}

/** Drops the "(implicit)"-style annotations PoB and trade sites add. */
export function stripTags(line: string): string {
  return line.replace(TAG_SUFFIX, "").trim();
}

function isModifierLike(line: string): boolean {
  // Any non-blank text counts: a sign, a digit or a word ("Allocates", "Grants").
  return /\S/.test(line);
}

/** Header keys that are neither name nor base. `Requires: Level 16, 31 Int` is one line. */
const HEADER_PROP =
  /^(requires|grants skill|item level|quality|sockets|levelreq|spirit|armour|evasion( rating)?|energy shield)$/i;

/** A paste with no separators. Decided by shape, not position. */
function splitBareBlocks(lines: readonly string[]): string[][] {
  const kept = lines.map((line) => line.trim()).filter((line) => line !== "");
  if (kept.length === 0) return [];
  const header: string[] = [];
  let index = 0;

  // `Item Class:` and `Rarity:` name the item, then name and base, then properties.
  if (/^(item class|rarity):/i.test(kept[0] as string)) {
    while (index < kept.length) {
      const line = kept[index] as string;
      const isMeta = /^(item class|rarity):/i.test(line);
      if (!isMeta && keyValue(line) !== undefined) break;
      header.push(line);
      index += 1;
    }
    return [header, ...(index < kept.length ? [kept.slice(index)] : [])];
  }

  // Otherwise name, base and often the class ("Wand"). Mods start at a sign, digit or verb.
  while (index < kept.length && header.length < 3) {
    const line = kept[index] as string;
    if (keyValue(line) !== undefined || /^[+\-%\d]|^(allocates|grants)\b/i.test(line)) break;
    header.push(line);
    index += 1;
  }
  return [header, ...(index < kept.length ? [kept.slice(index)] : [])];
}

/** Text with no `--------` (a trade site or Discord copy) still reads, the layout PoB accepts. */
function splitBlocks(lines: readonly string[]): string[][] {
  if (!lines.some((line) => SEPARATOR.test(line.trim()))) return splitBareBlocks(lines);
  const blocks: string[][] = [];
  let current: string[] = [];
  for (const raw of lines) {
    const line = raw.trimEnd();
    if (SEPARATOR.test(line.trim())) {
      if (current.length > 0) blocks.push(current);
      current = [];
    } else if (line.trim() !== "") {
      current.push(line);
    }
  }
  if (current.length > 0) blocks.push(current);
  return blocks;
}

function toNumber(value: string | undefined): number | undefined {
  if (value === undefined) return undefined;
  const match = /-?\d+(?:\.\d+)?/.exec(value.replace(/,/g, ""));
  return match ? Number(match[0]) : undefined;
}

function keyValue(line: string): [string, string] | undefined {
  const idx = line.indexOf(":");
  if (idx <= 0) return undefined;
  return [line.slice(0, idx).trim(), line.slice(idx + 1).trim()];
}

export function parseItemText(text: string): ParsedItem {
  const lines = text.split(/\r?\n/);
  const blocks = splitBlocks(lines);
  if (blocks.length === 0) throw new Error("empty item text");

  const header = blocks[0] ?? [];
  const meta = new Map<string, string>();
  const nameLines: string[] = [];
  /** Header keys that are properties, not names: "Requires", "Grants Skill", … */
  const headerProps: Array<[string, string]> = [];
  let inRequirements = false;
  for (const line of header) {
    const kv = keyValue(line);
    if (kv && /^(item class|rarity)$/i.test(kv[0])) meta.set(kv[0].toLowerCase(), kv[1]);
    else if (kv && HEADER_PROP.test(kv[0])) {
      inRequirements = /^requires$/i.test(kv[0]);
      headerProps.push([kv[0], kv[1]]);
    }
    // Its continuations are not named.
    else if (inRequirements) headerProps.push(["Requires", line.trim()]);
    else nameLines.push(line.trim());
  }

  const rarityKey = (meta.get("rarity") ?? "").toLowerCase();
  const rarity: Rarity = RARITY_MAP[rarityKey] ?? "unknown";

  let name: string | undefined;
  let baseType: string;
  if (rarity === "normal") {
    baseType = nameLines.at(-1) ?? "";
  } else if (nameLines.length >= 2) {
    name = nameLines[0];
    baseType = nameLines[1] as string;
  } else {
    // A magic item is one line, "Screaming Sapphire Ring", and its base is resolved later.
    baseType = nameLines[0] ?? "";
  }
  if (baseType === "") throw new Error("could not determine base type");

  const properties: Record<string, string> = {};
  const requirements: Record<string, string> = {};
  // `Requires: …` and `Grants Skill: …` carry no block of their own.
  for (const [key, value] of headerProps) {
    if (/^requires$/i.test(key)) requirements[key] = value;
    else properties[key] = value;
  }
  const modBlocks: string[][] = [];
  const typedBlocks: ModLine[][] = [];
  /** What the `{ … }` header above the next mod line says, if the paste has them. */
  let headerType: ModType | undefined;
  let headerTier: number | undefined;
  /** `Implicits: N` from PoB-style text, the game's own copy omits it. */
  let implicitCount: number | undefined;
  let itemLevel: number | undefined;
  let quality: number | undefined;
  let sockets: string | undefined;
  let corrupted = false;
  let mirrored = false;
  let unidentified = false;

  for (const rawBlock of blocks.slice(1)) {
    // A block is properties or mods, but a paste with no separators mixes them.
    const block: ModLine[] = [];
    // Flavour text is quoted, and only its first line opens the quote.
    let flavour = false;
    for (const line of rawBlock) {
      if (/^\s*"/.test(line.trim())) flavour = true;
      if (flavour) continue;
      // The header names the origin of the line under it.
      if (MOD_HEADER.test(line.trim())) {
        headerType = HEADER_TYPES.find(([pattern]) => pattern.test(line))?.[1];
        const tierText = TIER.exec(line)?.[1];
        headerTier = tierText === undefined ? undefined : Number(tierText);
        continue;
      }
      // PoB counts implicits so a rune cannot pass as an explicit mod.
      const count = /^Implicits: (\d+)$/i.exec(line.trim());
      if (count?.[1] !== undefined) {
        implicitCount = Number(count[1]);
        continue;
      }
      if (/^(corrupted|twice corrupted)$/i.test(line.trim())) {
        corrupted = true;
        continue;
      }
      if (/^(mirrored|split|unidentified)$/i.test(line.trim())) {
        if (/^mirrored$/i.test(line.trim())) mirrored = true;
        if (/^unidentified$/i.test(line.trim())) unidentified = true;
        continue;
      }

      const kv = keyValue(line);
      const lower = kv?.[0].toLowerCase() ?? "";
      if (kv === undefined) {
        // A header's type belongs to the line under it.
        const type = headerType ?? modTypeOf(line);
        const tier = headerTier;
        headerType = undefined;
        headerTier = undefined;
        const bounds = rollRange(line);
        block.push({
          text: stripTags(stripRollRanges(line)),
          type,
          ...(bounds === undefined ? {} : { bounds }),
          ...(tier === undefined ? {} : { tier }),
        });
      } else if (lower === "item level") itemLevel = toNumber(kv[1]);
      else if (lower === "quality") quality = toNumber(kv[1]);
      else if (lower === "sockets") sockets = kv[1];
      // Level and Dex come on later lines of their own.
      else if (lower === "requirements") continue;
      else if (lower === "level" || /^(str|dex|int|requires)$/i.test(kv[0]))
        requirements[kv[0]] = kv[1];
      else properties[kv[0]] = kv[1];
    }
    if (block.length === 0) continue;
    // A printed tag is more specific than the block's position.
    const typed = block.filter((mod) => isModifierLike(mod.text));
    typedBlocks.push(typed);
    modBlocks.push(typed.map((mod) => mod.text));
  }

  // The game's copy carries no `(implicit)` tag, so fall back to layout: implicits print first
  // (vendor/pob/src/Classes/Item.lua:524-528). `Implicits: N` wins when present.
  // shortcut: implicits only, and only with a second block. An implicit-only item is treated as
  // all-explicit, upgrade when a fixture shows that shape.
  const inferred = typedBlocks.flatMap((block, index) =>
    index === 0 && typedBlocks.length > 1
      ? block.map((mod) => (mod.type === undefined ? { ...mod, type: "implicit" as const } : mod))
      : block,
  );
  const modLines =
    implicitCount === undefined
      ? inferred
      : inferred.map((mod, index) =>
          mod.type === undefined
            ? { ...mod, type: (index < implicitCount ? "implicit" : "explicit") as ModType }
            : mod,
        );
  const mods = modLines.map((mod) => mod.text);

  return {
    itemClass: meta.get("item class"),
    rarity,
    name,
    baseType,
    itemLevel,
    quality,
    properties,
    requirements,
    mods,
    modLines,
    modBlocks,
    sockets,
    corrupted,
    mirrored,
    unidentified,
  };
}
