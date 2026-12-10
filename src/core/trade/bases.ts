/** `/api/trade2/data/items` reduced to what a search needs: a paste names the base the game
 * printed, which is not always the base the API knows. */

import type { ParsedItem } from "./parse";

export interface BaseEntry {
  type?: unknown;
  text?: unknown;
  name?: unknown;
  flags?: { unique?: unknown };
}

export interface BaseIndex {
  /** Canonical base types, longest first, so a suffix match finds the most specific. */
  bases: readonly string[];
  known: ReadonlySet<string>;
  /** Unique name to its canonical bases, plain base first. */
  uniques: ReadonlyMap<string, readonly string[]>;
}

/** Accepts the grouped payload, a bare entries array, or any mix. */
export function parseItemsPayload(payload: unknown): BaseEntry[] {
  const result = (payload as { result?: unknown })?.result;
  if (!Array.isArray(result)) throw new Error("items payload: missing result[]");
  return result.flatMap((group) => {
    const entries = (group as { entries?: unknown })?.entries;
    if (Array.isArray(entries)) return entries as BaseEntry[];
    return typeof (group as BaseEntry)?.type === "string" ? [group as BaseEntry] : [];
  });
}

export function buildBaseIndex(entries: readonly BaseEntry[]): BaseIndex {
  const bases = new Set<string>();
  const uniques = new Map<string, string[]>();
  for (const entry of entries) {
    if (typeof entry.type !== "string") continue;
    bases.add(entry.type);
    if (typeof entry.name !== "string" || entry.flags?.unique !== true) continue;
    const list = uniques.get(entry.name) ?? [];
    if (!list.includes(entry.type)) list.push(entry.type);
    uniques.set(entry.name, list);
  }
  for (const list of uniques.values()) list.sort((a, b) => a.length - b.length);
  return {
    bases: [...bases].sort((a, b) => b.length - a.length),
    known: bases,
    uniques,
  };
}

/** The longest base the line ends with, or ends with before ` of <suffix>`: a magic line is
 * `<prefix> <base> of <suffix>`, and the base is the only part the API knows. */
function matchBase(line: string, index: BaseIndex): string | undefined {
  for (const base of index.bases) {
    const at = line.indexOf(base);
    if (at === -1) continue;
    if (at > 0 && line[at - 1] !== " ") continue;
    const rest = line.slice(at + base.length);
    if (rest === "" || rest.startsWith(" of ")) return base;
  }
  return undefined;
}

/** What the search should send as `type` and `name`, if anything. */
export function resolveBase(item: ParsedItem, index: BaseIndex): { name?: string; type?: string } {
  if (item.rarity === "unique" && item.name !== undefined) {
    const canonical = index.uniques.get(item.name)?.[0];
    const type = canonical ?? baseType(item, index);
    return { name: item.name, ...(type === undefined ? {} : { type }) };
  }
  const type = baseType(item, index);
  return type === undefined ? {} : { type };
}

function baseType(item: ParsedItem, index: BaseIndex): string | undefined {
  if (index.known.has(item.baseType)) return item.baseType;
  // A normal, rare or unique paste prints the base on its own line, so an unknown one is sent
  // as printed. A magic line wraps affixes around it, an unknown rarity may be either.
  if (item.rarity === "normal" || item.rarity === "rare" || item.rarity === "unique") {
    return item.baseType;
  }
  return matchBase(item.baseType, index);
}
