import { parseItemText } from "../../src/core/trade";
import { scoreWaystone, type DangerScore, type SeverityOverrides } from "../../src/core/data";

/** The tier is only in the base line, a bare mod list has none and scores as tier 1. */
export function waystoneTier(text: string): number {
  return Number(/Waystone \(Tier (\d+)\)/.exec(text)?.[1] ?? 0);
}

function parseOrNone(text: string): string[] {
  try {
    return parseItemText(text).mods;
  } catch {
    return [];
  }
}

/** A price check sees every item, so only a tier or the item class makes it a waystone there.
 *  `loose` is the waystone screen, where a paste is a waystone by definition. */
export function readWaystone(
  text: string,
  options: { overrides?: SeverityOverrides; loose?: boolean } = {},
): (DangerScore & { tier: number }) | undefined {
  if (text.trim() === "") return undefined;
  // A trade link is a query, never an item to score.
  if (/^https?:\/\//i.test(text.trim())) return undefined;
  const tier = waystoneTier(text);
  // The parser throws on a trade URL, which used to take the window down.
  const parsed = parseOrNone(text);
  if (!options.loose && tier === 0 && !/Item Class: Waystone/i.test(text)) return undefined;
  // Without a header the parser has no block to read, so a loose paste is scored line by line.
  const mods =
    parsed.length > 0
      ? parsed
      : text
          .split(/\r?\n/)
          .map((line) => line.trim())
          .filter(
            (line) =>
              line !== "" &&
              !/^-+$/.test(line) &&
              // The base line is the waystone's own name, not a mod to weigh.
              !/^(Item Class|Rarity):/i.test(line) &&
              !/^Waystone \(Tier \d+\)$/i.test(line),
          );
  if (mods.length === 0) return undefined;
  return { ...scoreWaystone(mods, tier || 1, options.overrides ?? {}), tier };
}

/** A tier 15 waystone already scores 30, so the total is nearly a tier badge. What tells two t15
 *  maps apart is what the mods add on top of the tier. */
export function modWeight(score: DangerScore & { tier: number }): number {
  return score.score - Math.max(0, Math.min(score.tier, 15)) * 2;
}

/** How much of a score is the "unknown mod" guess. A number that leans on it should not be shown
 *  as measured. */
export function unrecognised(score: DangerScore): number {
  return score.findings.filter((finding) => finding.reason === "unrecognised mod").length;
}

/** Worst mods first, then cheapest, because that is the question a shopping list answers. */
export function byDanger<
  T extends { score: DangerScore & { tier: number }; price?: { amount: number } },
>(rows: readonly T[]): readonly T[] {
  return rows.toSorted((a, b) => {
    const weight = modWeight(b.score) - modWeight(a.score);
    if (weight !== 0) return weight;
    return (a.price?.amount ?? Infinity) - (b.price?.amount ?? Infinity);
  });
}
