/**
 * Chaos-orb odds: orbs to land one wanted mod on a rare. One orb swaps one affix, so it cannot
 * land every target. Tier weight over its side's pool, six mods. Ignores fractured, desecrated
 * and the meta-crafts that change weights.
 */

export type { CraftTier } from "../pob/types";
import type { CraftTier } from "../pob/types";

/** One target's own odds, for the per-mod line the table shows. */
export interface TargetChance {
  group: string;
  text: string;
  side: "prefix" | "suffix";
  /** Chance that one fixed affix slot of that side is this group at an accepted tier. */
  perSlot: number;
}

export function targetChances(
  targets: readonly Target[],
  groups: ReadonlyMap<string, GroupChance>,
): TargetChance[] {
  return targets
    .filter((target) => target.on !== false)
    .map((target) => {
      const group = groups.get(target.group);
      const available = group?.tiers.length ?? 0;
      const accepted = target.atLeast === "any" ? available : Math.min(target.atLeast, available);
      return {
        group: target.group,
        text: group?.tiers[Math.max(accepted, 1) - 1]?.text ?? target.text,
        side: target.side,
        perSlot: targetChance(target, groups),
      };
    });
}

/** Chance that n independent orbs have given you one of the targets by now. */
export function confidence(perOrb: number, orbs: number): number {
  if (perOrb <= 0) return 0;
  if (perOrb >= 1) return 1;
  return 1 - Math.pow(1 - perOrb, orbs);
}

/** The orbs it takes to reach `level` confidence: the inverse of `confidence`, rounded up. */
export function orbsFor(perOrb: number, level = 0.99): number {
  if (perOrb <= 0) return Infinity;
  if (perOrb >= 1) return 1;
  return Math.ceil(Math.log(1 - level) / Math.log(1 - perOrb));
}

/** A mod the player wants to hit. */
export interface Target {
  /** Mod group, so the pool is looked up by what the mod does, not by how it reads. */
  group: string;
  /** Shown on screen, e.g. `+3 to Level of all Minion Skills`. */
  text: string;
  side: "prefix" | "suffix";
  /** Tiers of this group the item level allows, best first. */
  tiers: string[];
  /** How many of those tiers are good enough: 1 means the best one only, `'any'` every tier. */
  atLeast: number | "any";
  /** A parked mod keeps its tier but stops counting, so odds compare with and without it. */
  on?: boolean;
}

/** Weight sums per group, per side. The unit the odds work in. */
export interface GroupChance {
  group: string;
  side: "prefix" | "suffix";
  /** Chance one affix slot on that side lands this group. */
  chance: number;
  /** The mod's "type", e.g. `['Attack']` or `['Elemental resistance', 'Fire resistance']`. */
  tags: string[];
  /** The catalyst that would enhance it, when one does. */
  catalyst?: string;
  /** Tiers, best first, each with its share of the group. */
  tiers: Array<{ text: string; level: number; share: number }>;
}

export function groupChances(tiers: readonly CraftTier[]): Map<string, GroupChance> {
  const pools: Record<"prefix" | "suffix", Map<string, CraftTier[]>> = {
    prefix: new Map(),
    suffix: new Map(),
  };
  for (const tier of tiers) {
    const side = tier.type === "Prefix" ? "prefix" : "suffix";
    pools[side].set(tier.group, [...(pools[side].get(tier.group) ?? []), tier]);
  }

  const out = new Map<string, GroupChance>();
  for (const side of ["prefix", "suffix"] as const) {
    const groups = pools[side];
    const total = [...groups.values()].flat().reduce((sum, tier) => sum + tier.weight, 0);
    if (total === 0) continue;
    for (const [group, members] of groups) {
      const weight = members.reduce((sum, tier) => sum + tier.weight, 0);
      const raw = sharedTags(members);
      const catalyst = catalystsFor(raw)[0];
      out.set(group, {
        group,
        side,
        chance: weight / total,
        tags: collapseTags(raw),
        ...(catalyst === undefined ? {} : { catalyst }),
        tiers: [...members]
          .sort((a, b) => b.level - a.level)
          .map((tier) => ({ text: tier.text, level: tier.level, share: tier.weight / weight })),
      });
    }
  }
  return out;
}

/** Tags present on every tier of the group, in the first tier's order. */
function sharedTags(tiers: readonly CraftTier[]): string[] {
  const first = tiers[0]?.tags ?? [];
  return first.filter((tag) => tiers.every((tier) => tier.tags.includes(tag)));
}

/**
 * Share of tiers with the game's weights rather than PoB's flat 1, which makes every tier look
 * equally likely.
 */
export function weighedShare(tiers: readonly CraftTier[]): number {
  if (tiers.length === 0) return 0;
  return tiers.filter((tier) => tier.weighed === true).length / tiers.length;
}

/** What a player calls each type. Order matters: it is the order the chips appear in. */
const TYPE_ORDER: ReadonlyArray<readonly [string, string]> = [
  ["attack", "Attack"],
  ["caster", "Caster"],
  ["minion", "Minion"],
  ["gem", "Gem"],
  ["physical", "Physical"],
  ["fire", "Fire"],
  ["cold", "Cold"],
  ["lightning", "Lightning"],
  ["chaos", "Chaos"],
  ["elemental", "Elemental"],
  ["critical", "Critical"],
  ["speed", "Speed"],
  ["ailment", "Ailment"],
  ["attribute", "Attribute"],
  ["life", "Life"],
  ["mana", "Mana"],
  ["defences", "Defences"],
];

/** PoB tags are schema, not language. Keep the ones a player would name. */
function collapseTags(raw: readonly string[]): string[] {
  const tags = new Set(raw.map((tag) => tag.toLowerCase()));
  const elements = raw
    .map((tag) => /^(.*)_resistance$/.exec(tag.toLowerCase())?.[1])
    .filter((element): element is string => element !== undefined);
  const named = [...new Set(elements.filter((element) => element !== "elemental"))];
  const out: string[] = [];
  if (named.length > 1) out.push("Elemental resistance");
  else if (named.length === 1) out.push(`${cap(named[0]!)} resistance`);
  else if (elements.includes("elemental")) out.push("Elemental resistance");

  // A named element already implies "elemental", so the generic tag adds nothing to it.
  const specific = ["fire", "cold", "lightning", "chaos"].some((element) => tags.has(element));
  for (const [tag, label] of TYPE_ORDER) {
    if (!tags.has(tag) || (tag === "elemental" && specific) || out.includes(`${label} resistance`))
      continue;
    out.push(label);
  }
  return out;
}

function cap(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/**
 * Which catalyst enhances a mod, PoB's table: a catalyst matches one or more mod tags and any hit
 * earns the quality bonus. Rings and amulets only.
 */
const CATALYSTS: ReadonlyArray<{ name: string; tags: readonly string[] }> = [
  { name: "Flesh Catalyst", tags: ["life"] },
  { name: "Neural Catalyst", tags: ["mana"] },
  { name: "Carapace Catalyst", tags: ["defences", "armour", "evasion", "energyshield"] },
  { name: "Uul-Netol's Catalyst", tags: ["physical"] },
  { name: "Xoph's Catalyst", tags: ["fire"] },
  { name: "Tul's Catalyst", tags: ["cold"] },
  { name: "Esh's Catalyst", tags: ["lightning"] },
  { name: "Chayula's Catalyst", tags: ["chaos"] },
  { name: "Reaver Catalyst", tags: ["attack"] },
  { name: "Sibilant Catalyst", tags: ["caster"] },
  { name: "Skittering Catalyst", tags: ["speed"] },
  { name: "Adaptive Catalyst", tags: ["attribute"] },
  { name: "Necrotic Catalyst", tags: ["minion"] },
];

/** The catalysts whose quality a mod of these tags would gain from. */
export function catalystsFor(tags: readonly string[]): string[] {
  const own = new Set(tags.map((tag) => tag.toLowerCase()));
  return CATALYSTS.filter((catalyst) => catalyst.tags.some((tag) => own.has(tag))).map(
    (catalyst) => catalyst.name,
  );
}

/** One slot's chance: the group's share of its side times the accepted tiers' share. */
export function targetChance(target: Target, groups: ReadonlyMap<string, GroupChance>): number {
  const group = groups.get(target.group);
  if (group === undefined) return 0;
  const accepted = target.atLeast === "any" ? group.tiers : group.tiers.slice(0, target.atLeast);
  const share = accepted.reduce((sum, tier) => sum + tier.share, 0);
  return group.chance * Math.min(share, 1);
}

/**
 * Chance one chaos orb lands any target. The side is a coin flip, so average both sides, each
 * summed over distinct target groups.
 */
export function chaosChance(
  targets: readonly Target[],
  groups: ReadonlyMap<string, GroupChance>,
): number {
  // A parked mod is still on the list, it just does not count.
  targets = targets.filter((target) => target.on !== false);
  if (targets.length === 0) return 0;
  const side = (wanted: "prefix" | "suffix") =>
    Math.min(
      targets
        .filter((target) => target.side === wanted)
        .reduce((total, target) => total + targetChance(target, groups), 0),
      1,
    );
  return (side("prefix") + side("suffix")) / 2;
}

/**
 * What a typed line matches. Rolls read `(10-19)` and players type `19`, so drop numbers and
 * require every word in the tier text. One entry per group, best tier.
 */
export interface ModMatch {
  group: string;
  side: "prefix" | "suffix";
  /** The mod's type, e.g. `['Attack']`. */
  tags: string[];
  /** The catalysts that would enhance it, empty for a mod quality cannot touch. */
  catalysts: string[];
  /** The best tier the item level allows, which is what the screen shows. */
  text: string;
  level: number;
  /** Chance one affix slot on that side lands this group. */
  chance: number;
  /** Every tier of the group the item level allows, best first. */
  tiers: string[];
}

export function matchMods(query: string, groups: ReadonlyMap<string, GroupChance>): ModMatch[] {
  const typed = words(query);
  if (typed.length === 0) return [];
  const out: ModMatch[] = [];
  for (const group of groups.values()) {
    for (const tier of group.tiers) {
      const text = words(tier.text);
      if (!typed.every((word) => text.some((own) => own.includes(word)))) continue;
      out.push({
        group: group.group,
        side: group.side,
        tags: group.tags,
        catalysts: group.catalyst === undefined ? [] : [group.catalyst],
        text: tier.text,
        level: tier.level,
        chance: group.chance,
        tiers: group.tiers.map((entry) => entry.text),
      });
      break;
    }
  }
  // Most likely first, which is usually what the player is asking about.
  return out.toSorted((a, b) => b.chance - a.chance);
}

/** Lowercased words with every number, sign and bracket stripped. */
function words(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[+-]?\d+(\.\d+)?/g, " ")
    .replace(/[^a-z% ]+/g, " ")
    .split(/\s+/)
    .filter((word) => word !== "");
}
