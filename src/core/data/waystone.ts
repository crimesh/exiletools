/**
 * Weights sum to a danger band, ordered by what kills a character: unavoidable damage, dodgeable
 * damage, defences, rewards. Roll magnitudes are ignored.
 */

export type DangerLevel = "safe" | "caution" | "dangerous" | "deadly";

export interface DangerMod {
  /** Case-insensitive, unanchored. */
  pattern: RegExp;
  weight: number;
  /** Shown next to the weight. */
  reason: string;
}

/** Most dangerous first, so the UI lists the scariest at the top. */
export const DANGER_MODS: readonly DangerMod[] = [
  { pattern: /less recovery rate/i, weight: 30, reason: "flasks and leech barely work" },
  { pattern: /reduced flask charges/i, weight: 25, reason: "fewer panic buttons" },
  { pattern: /penetrates \d+% .*resist/i, weight: 28, reason: "resistances stop protecting you" },
  {
    pattern: /extra (cold|fire|lightning|chaos)/i,
    weight: 26,
    reason: "damage you cannot mitigate",
  },
  { pattern: /cursed with/i, weight: 24, reason: "a curse you cannot avoid" },
  { pattern: /additional projectiles/i, weight: 22, reason: "more overlapping hits" },
  { pattern: /break armour/i, weight: 20, reason: "armour stops protecting you" },
  {
    pattern: /critical damage bonus|increased critical hit chance/i,
    weight: 18,
    reason: "burst damage",
  },
  {
    pattern: /increased attack, cast and movement speed/i,
    weight: 16,
    reason: "less time to react",
  },
  { pattern: /monster damage/i, weight: 15, reason: "more damage everywhere" },
  {
    pattern: /elemental ailment application|ailment threshold/i,
    weight: 14,
    reason: "ailments land more often",
  },
  { pattern: /poison|bleeding|ignite/i, weight: 12, reason: "damage over time" },
  { pattern: /increased area of effect/i, weight: 10, reason: "harder to step out of" },
  { pattern: /elemental resistances/i, weight: 9, reason: "your damage is reduced" },
  { pattern: /more monster life|increased monster life/i, weight: 8, reason: "longer fights" },
  {
    pattern: /monsters are (armoured|evasive)|extra energy shield/i,
    weight: 7,
    reason: "harder to kill",
  },
  {
    pattern: /stun threshold|reduced extra damage from critical/i,
    weight: 6,
    reason: "less control",
  },
  { pattern: /patches of .*ground|ground/i, weight: 5, reason: "positioning tax" },
  {
    pattern:
      /additional packs|magic pack size|additional strongbox|contains .*(essence|shrine|rogue exile)/i,
    weight: 4,
    reason: "more to fight",
  },
  { pattern: /increased gold/i, weight: 0, reason: "free" },
];

/** Tuned so a typical rare waystone lands in `caution`. */
const BANDS: ReadonlyArray<{ level: DangerLevel; min: number }> = [
  { level: "deadly", min: 70 },
  { level: "dangerous", min: 40 },
  { level: "caution", min: 15 },
  { level: "safe", min: 0 },
];

/** What the user says about a line, whatever the tables think. */
export type Severity = "good" | "warn" | "deadly";

export interface DangerFinding {
  text: string;
  weight: number;
  /** The category, stable across waystones, so a profile can override it. */
  key: string;
  reason: string;
}

export interface DangerScore {
  score: number;
  level: DangerLevel;
  findings: DangerFinding[];
}

/** A profile: one severity per category, absent means the table's own weight. */
export type SeverityOverrides = Readonly<Record<string, Severity>>;

/** A forced severity overrides the table, the band still comes from the total. */
const SEVERITY_WEIGHT: Record<Severity, number> = { good: 0, warn: 15, deadly: 30 };

/** A profile is user data: a saved blank or a typo must fall back to the table, not score NaN. */
function severityWeight(value: unknown): number | undefined {
  return typeof value === "string" && value in SEVERITY_WEIGHT
    ? SEVERITY_WEIGHT[value as Severity]
    : undefined;
}

/** `tier` is its own weight, a tier 15 waystone is dangerous even with mild mods. */
export function scoreWaystone(
  mods: readonly string[],
  tier = 1,
  overrides: SeverityOverrides = {},
): DangerScore {
  const findings: DangerFinding[] = [];
  let score = Math.max(0, Math.min(tier, 15)) * 2;

  for (const raw of mods) {
    const text = raw.trim();
    if (text === "") continue;
    const match = DANGER_MODS.find((mod) => mod.pattern.test(text));
    // Not assumed harmless: a new league's mod must not read as `safe`. Weighted at the top of
    // the known range, so one unknown line alone reaches `caution`.
    const finding = match ?? { weight: 15, reason: "unrecognised mod" };
    // A pattern is the category, an unknown line can only stand for itself.
    const key = match === undefined ? `text:${text.toLowerCase()}` : match.pattern.source;
    const severity = overrides[key];
    const forced = severityWeight(severity);
    const weight = forced ?? finding.weight;
    findings.push({
      text,
      weight,
      key,
      reason: forced === undefined ? finding.reason : `${severity}: ${finding.reason}`,
    });
    score += weight;
  }

  findings.sort((a, b) => b.weight - a.weight);
  const level = BANDS.find((band) => score >= band.min)?.level ?? "safe";
  return { score, level, findings };
}
