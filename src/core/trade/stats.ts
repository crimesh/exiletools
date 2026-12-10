/** Mod line to trade stat id. `GET /api/trade2/data/stats` returns 8317 entries over the groups
 * pseudo, explicit, implicit, fractured, crafted, enchant, rune, desecrated, sanctum and skill.
 * `text` carries no sign, so matching must pick a type. */

export interface TradeStat {
  id: string;
  text: string;
  type: string;
}

export interface StatGroup {
  id: string;
  label: string;
  entries: TradeStat[];
}

export interface StatIndex {
  /** normalized text → candidate stats, ordered by TYPE_PRIORITY */
  byText: Map<string, TradeStat[]>;
  /** `(Local)` twins. Gear adds the suffix, so its lines never match the plain wording. */
  byLocal: Map<string, TradeStat[]>;
}

const LOCAL_SUFFIX = / \(local\)$/i;

/** Every signed number becomes `#`: "+18 to maximum Life" → "# to maximum Life". */
export function normalizeStatText(line: string): string {
  return line
    .replace(/[+\-−–]?(?:\d+(?:\.\d+)?|\.\d+)/g, "#")
    .replace(/\s+/g, " ")
    .trim();
}

/** Number of `#` placeholders in a normalized template. */
export function placeholderCount(normalized: string): number {
  return (normalized.match(/#/g) ?? []).length;
}

/** Preferred stat types for gear, best first. */
const TYPE_PRIORITY = [
  "explicit",
  "implicit",
  "fractured",
  "crafted",
  "enchant",
  "augment",
  "rune",
  "desecrated",
  "sanctum",
  "skill",
  "pseudo",
] as const;

/** Item text prints `(augment)`, the payload files the same entries under group `rune`. */
const TYPE_ALIASES: Record<string, string> = { rune: "augment", augment: "rune" };

export function typeRank(type: string): number {
  const rank = TYPE_PRIORITY.indexOf(type as never);
  return rank === -1 ? TYPE_PRIORITY.length : rank;
}

/** Accepts the real grouped payload, a bare entries array, or any mix. */
export function parseStatsPayload(payload: unknown): TradeStat[] {
  const result = (payload as { result?: unknown })?.result;
  if (!Array.isArray(result)) throw new Error("stats payload: missing result[]");
  const flat: TradeStat[] = [];
  for (const group of result) {
    if (group && Array.isArray((group as StatGroup).entries)) {
      for (const entry of (group as StatGroup).entries) {
        if (typeof entry?.id === "string" && typeof entry?.text === "string") {
          flat.push({
            id: entry.id,
            text: entry.text,
            type: entry.type ?? (group as StatGroup).id,
          });
        }
      }
    } else if (
      group &&
      typeof (group as TradeStat).id === "string" &&
      typeof (group as TradeStat).text === "string"
    ) {
      flat.push(group as TradeStat);
    }
  }
  return flat;
}

export function buildStatIndex(stats: readonly TradeStat[]): StatIndex {
  const byText = new Map<string, TradeStat[]>();
  const byLocal = new Map<string, TradeStat[]>();
  for (const stat of stats) {
    const key = normalizeStatText(stat.text);
    push(byText, key, stat);
    // Indexed under both keys: plain for `matchStat`, stripped for the local lookup.
    const local = LOCAL_SUFFIX.test(key) ? key.replace(LOCAL_SUFFIX, "") : undefined;
    if (local !== undefined) push(byLocal, local, stat);
  }
  for (const list of byText.values()) list.sort((a, b) => typeRank(a.type) - typeRank(b.type));
  return { byText, byLocal };
}

function push(map: Map<string, TradeStat[]>, key: string, stat: TradeStat): void {
  const existing = map.get(key);
  if (existing) existing.push(stat);
  else map.set(key, [stat]);
}

/** `explicit`, `implicit`, `explicit (local)`. Tells apart one wording filed under several ids. */
export function statLabel(stat: TradeStat): string {
  return LOCAL_SUFFIX.test(stat.text) ? `${stat.type} (local)` : stat.type;
}

/** The `(Local)` version of a stat with the same type, local and global wording is identical. */
export function localVariant(index: StatIndex, stat: TradeStat): TradeStat | undefined {
  const key = normalizeStatText(stat.text).replace(LOCAL_SUFFIX, "");
  return index.byLocal.get(key)?.find((twin) => twin.type === stat.type);
}

export interface StatMatch {
  stat: TradeStat;
  /** Values from the item line, in placeholder order. */
  values: number[];
  /** Candidates that lost the type tie-break, for the UI's "did you mean" list. */
  alternatives: TradeStat[];
}

const NUMBER = /[+\-−–]?(?:\d+(?:\.\d+)?|\.\d+)/g;

export function matchStat(
  index: StatIndex,
  line: string,
  preferType?: string,
): StatMatch | undefined {
  const normalized = normalizeStatText(line);
  const candidates = index.byText.get(normalized);
  if (!candidates || candidates.length === 0) return undefined;

  const values = (line.match(NUMBER) ?? []).map((n) => Number(n.replace(/[−–]/g, "-")));
  if (values.length !== placeholderCount(normalized)) return undefined;

  const alias = preferType === undefined ? undefined : TYPE_ALIASES[preferType];
  const wanted = (type: string) => type === preferType || type === alias;
  const ordered = preferType
    ? candidates.toSorted((a, b) => Number(wanted(b.type)) - Number(wanted(a.type)))
    : candidates;

  return {
    stat: ordered[0] as TradeStat,
    values,
    alternatives: ordered.slice(1),
  };
}
