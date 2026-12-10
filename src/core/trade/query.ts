import type { BaseIndex } from "./bases";
import { resolveBase } from "./bases";
import type { ModLine, ParsedItem } from "./parse";
import {
  localVariant,
  matchStat,
  normalizeStatText,
  statLabel,
  type StatIndex,
  type StatMatch,
  type TradeStat,
} from "./stats";

/** The subset of the search body we produce. */
export interface TradeQuery {
  query: {
    status: { option: TradeStatus };
    name?: string;
    type?: string;
    stats: Array<{
      type: "and" | "count";
      value?: { min?: number; max?: number };
      filters: Array<{ id: string; value?: { min?: number; max?: number }; disabled?: boolean }>;
    }>;
    filters?: Record<string, unknown>;
  };
  sort: { price: "asc" };
}

/** `online` is in game now, `securable` in a hideout with a stash, `any` includes logged off. */
export type TradeStatus = "online" | "securable" | "any";

export interface BuildQueryOptions {
  /** Online sellers only by default. */
  status?: TradeStatus;
  /** How far below the matched roll a listing may be. 0.9 is within 10%. */
  rollTolerance?: number;
  /** A unique's name is its identity, not a filter. */
  matchName?: boolean;
  /** More filters means fewer hits. */
  maxStats?: number;
  /** Lines to leave out. A `(Local)` mod only exists on that base, so it matches nothing. */
  ignore?: readonly string[];
  /** Which candidate stat to use per line, 0 is the best match. */
  pick?: Readonly<Record<string, number>>;
  /** Property filters switched off, by key. */
  ignoreProps?: readonly string[];
  /** Overrides the derived minimum. `''` means "has the mod, any roll". */
  bounds?: Readonly<Record<string, { min?: number | ""; max?: number | "" }>>;
  /** Known base types, so a paste that names one the API does not know still searches. */
  bases?: BaseIndex;
  /** One pseudo filter for the resistance or attribute lines. */
  pseudo?: boolean;
}

/** Lines one pseudo stat can replace, normalized. Summed, one filter finds more. */
const PSEUDO_GROUPS: ReadonlyArray<{ id: string; label: string; lines: readonly string[] }> = [
  {
    id: "pseudo.pseudo_total_elemental_resistance",
    label: "elemental resistance",
    lines: ["#% to fire resistance", "#% to cold resistance", "#% to lightning resistance"],
  },
  {
    id: "pseudo.pseudo_total_attributes",
    label: "attributes",
    lines: ["# to strength", "# to dexterity", "# to intelligence"],
  },
];

/** One stat standing in for several lines. */
export interface PseudoFilter {
  id: string;
  label: string;
  min: number;
  replaced: readonly string[];
}

/** The summed filter, when two or more of a group's lines are in the search. */
function pseudoFilter(used: QueryPlan["used"]): PseudoFilter | undefined {
  for (const group of PSEUDO_GROUPS) {
    const lines = used.filter((entry) =>
      group.lines.includes(normalizeStatText(entry.line).toLowerCase()),
    );
    if (lines.length < 2) continue;
    const min = lines.reduce((sum, entry) => sum + (entry.filter.value?.min ?? 0), 0);
    return { id: group.id, label: group.label, min, replaced: lines.map((entry) => entry.line) };
  }
  return undefined;
}

/** A filter on the item's non-mod numbers, one switch in the UI. */
export interface PropertyFilter {
  key: "quality" | "level" | "corrupted";
  /** `quality 20`, `level 65`, `not corrupted`. */
  label: string;
  /** The piece of `query.filters` this row sets. */
  filter: Record<string, unknown>;
}

export interface QueryPlan {
  query: TradeQuery;
  /** What made it into the query. */
  used: Array<{ line: string; match: StatMatch; filter: StatFilter }>;
  skipped: Array<{ line: string; reason: "no-stat" | "over-limit" }>;
  /** In item order, so the caller can toggle without rebuilding. */
  candidates: QueryFilter[];
  /** Switched off ones included, or a row could never be switched back on. */
  properties: PropertyFilter[];
  /** The same search needing one mod fewer, for when the exact one finds nothing. */
  relaxed?: TradeQuery;
  /** The single filter that replaced several lines. */
  pseudo?: PseudoFilter;
}

/** One mod line: what it matches and the filters it would produce. */
export interface QueryFilter {
  line: string;
  /** One per candidate stat, several when a wording exists in more than one form. */
  filters: StatFilter[];
  /** With no user overrides, the starting point for the inputs. */
  derived: StatFilter;
  /** What each candidate stat is, in a word. */
  labels: string[];
  /** The tier's own range, when the paste stated it. */
  bounds?: { min: number; max: number };
  /** Display only, the API has no tier filter. */
  tier?: number;
  /** Index into `filters` of the one actually used. */
  pick: number;
  disabled: boolean;
}

export interface StatFilter {
  id: string;
  value?: { min?: number; max?: number };
}

/** The same roll under one of the line's candidate stats. */
function statFilters(
  match: StatMatch,
  rollTolerance: number,
  stat: TradeStat = match.stat,
): StatFilter {
  return match.values.length === 0
    ? { id: stat.id } // presence only, the API accepts an id with no value
    : { id: stat.id, value: { min: rollFloor(comparableValue(match.values), rollTolerance) } };
}

/** The user's bounds instead of the derived minimum. No `value` at all means "has this mod". */
function applyBounds(
  filter: StatFilter,
  bounds: { min?: number | ""; max?: number | "" },
): StatFilter {
  const value: { min?: number; max?: number } = {};
  if (typeof bounds.min === "number") value.min = bounds.min;
  if (typeof bounds.max === "number") value.max = bounds.max;
  return Object.keys(value).length === 0 ? { id: filter.id } : { id: filter.id, value };
}

/** Minimum acceptable roll, widened toward worse: 18 → 16, and -10 → -11 for a malus. */
export function rollFloor(value: number, tolerance: number): number {
  const margin = 1 - tolerance;
  const scaled = value >= 0 ? value * (1 - margin) : value * (1 + margin);
  // -10 * 1.1 is -11.000000000000002, and the floor would land on -12.
  return Math.floor(Number(scaled.toFixed(6)));
}

/** The value the API compares. Measured 2026-11-25 on "Adds # to # Physical Damage", one min/max
 * pair hit the midpoint: {min:4,max:4} gave 105 items, {min:4,max:9} 924, {min:4} 2614. */
export function comparableValue(values: readonly number[]): number {
  if (values.length === 0) return 0;
  if (values.length === 1) return values[0] as number;
  return values.reduce((a, b) => a + b, 0) / values.length;
}

/** Quality above 20 only, level on rares below the endgame bracket, corruption only when clean. */
export function propertyFilters(item: ParsedItem): PropertyFilter[] {
  const out: PropertyFilter[] = [];

  // 20% is the default craft, a min of 20 filters out nothing.
  if (item.quality !== undefined && item.quality > 20) {
    out.push({
      key: "quality",
      label: `quality ${item.quality}`,
      filter: { type_filters: { filters: { quality: { min: item.quality } } } },
    });
  }

  const level = Number(item.requirements["Level"]);
  if (item.rarity === "rare" && Number.isFinite(level) && level > 0) {
    // Past 75 a rare's requirement is decided by its mods.
    const low = item.itemLevel === undefined || item.itemLevel <= 75;
    if (low) {
      out.push({
        key: "level",
        label: `level ${level}`,
        filter: { req_filters: { filters: { lvl: { max: level } } } },
      });
    }
  }

  if (!item.corrupted) {
    out.push({
      key: "corrupted",
      label: "not corrupted",
      filter: { misc_filters: { filters: { corrupted: { option: "false" } } } },
    });
  }

  return out;
}

export function buildQuery(
  item: ParsedItem,
  index: StatIndex,
  options: BuildQueryOptions = {},
): QueryPlan {
  const { status = "online", rollTolerance = 0.9, maxStats = 6, ignore = [] } = options;
  const ignored = new Set(ignore);
  const used: QueryPlan["used"] = [];
  const properties = propertyFilters(item);
  const skipped: QueryPlan["skipped"] = [];
  const candidates: QueryFilter[] = [];
  const seen = new Set<string>();

  // Several mod types share wording, filtering an implicit as explicit matches nothing.
  const lines: ModLine[] =
    item.modLines.length > 0 ? item.modLines : item.mods.map((text) => ({ text, type: undefined }));

  for (const { text: line, type, bounds, tier } of lines) {
    const match = matchStat(index, line, type);
    if (!match) {
      skipped.push({ line, reason: "no-stat" });
      candidates.push({
        line,
        filters: [],
        derived: { id: "" },
        labels: [],
        ...(bounds === undefined ? {} : { bounds }),
        ...(tier === undefined ? {} : { tier }),
        disabled: true,
        pick: 0,
      });
      continue;
    }
    // Body armour's own evasion is the `(Local)` stat. The plain wording is a global buff armour
    // cannot have: 0 results on a live Briskwrap, 4 with the local stat.
    const local = localVariant(index, match.stat);
    const alternatives =
      local === undefined ? match.alternatives : [match.stat, ...match.alternatives];
    const best: StatMatch =
      local === undefined ? { ...match, alternatives } : { ...match, stat: local, alternatives };

    // One line can match several stat ids, but only the chosen one is sent: six `count` groups
    // is a 400, and `and` on all of them matches nothing. The UI swaps `pick` instead.
    const stats = [best.stat, ...alternatives];
    const filters = stats.map((stat) => statFilters(best, rollTolerance, stat));
    const pick = options.pick?.[line] ?? 0;
    const chosen = filters[pick] ?? filters[0];
    const bound = options.bounds?.[line];
    // Same stat id either way, only the value changes.
    const filter =
      chosen === undefined || bound === undefined ? chosen : applyBounds(chosen, bound);
    candidates.push({
      line,
      filters,
      derived: chosen ?? { id: "" },
      labels: stats.map(statLabel),
      ...(bounds === undefined ? {} : { bounds }),
      ...(tier === undefined ? {} : { tier }),
      disabled: ignored.has(line),
      pick,
    });
    if (ignored.has(line) || filter === undefined) continue;
    if (used.length >= maxStats) {
      skipped.push({ line, reason: "over-limit" });
      continue;
    }
    if (seen.has(filter.id)) continue;
    seen.add(filter.id);
    used.push({ line, match: best, filter });
  }

  const pseudo = options.pseudo === true ? pseudoFilter(used) : undefined;
  const filters = used
    .filter((entry) => pseudo === undefined || !pseudo.replaced.includes(entry.line))
    .map(({ filter }) => filter);
  if (pseudo !== undefined) filters.push({ id: pseudo.id, value: { min: pseudo.min } });

  // Min only: an upper bound would exclude the better items a buyer wants to compare.
  const query: TradeQuery = {
    query: {
      status: { option: status },
      // Every mod switched off means "anything of this base", and an empty `and` group is not a
      // documented body.
      stats: filters.length === 0 ? [] : [{ type: "and", filters }],
    },
    sort: { price: "asc" },
  };

  const skippedProps = new Set(options.ignoreProps ?? []);
  const enabledProps = properties.filter((property) => !skippedProps.has(property.key));
  if (enabledProps.length > 0) {
    query.query.filters = Object.assign({}, ...enabledProps.map((property) => property.filter));
  }

  const known = options.bases === undefined ? undefined : resolveBase(item, options.bases);
  const type = known === undefined ? item.baseType : known.type;
  if (type) query.query.type = type;
  const name =
    options.matchName === false
      ? undefined
      : (known?.name ?? (item.rarity === "unique" ? item.name : undefined));
  if (name) query.query.name = name;

  // Same filters, one optional. The API caps complexity, so this is a fallback only.
  const relaxed =
    filters.length > 1
      ? {
          ...query,
          query: {
            ...query.query,
            stats: [{ type: "count" as const, value: { min: filters.length - 1 }, filters }],
          },
        }
      : undefined;

  return {
    query,
    used,
    skipped,
    candidates,
    properties,
    ...(relaxed === undefined ? {} : { relaxed }),
    ...(pseudo === undefined ? {} : { pseudo }),
  };
}
