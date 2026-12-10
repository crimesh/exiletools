import type { EngineStats, EquipResult } from "../../src/core/pob/types";
import { engine } from "./ipc";

/** The stats a diff reports, in table order, with the short name a row uses. */
export const DIFF_STATS: Array<[key: string, label: string, short: string]> = [
  ["TotalDPS", "Total DPS", "dps"],
  ["FullDPS", "Full DPS", "full dps"],
  ["AverageHit", "Average hit", "hit"],
  ["Life", "Life", "life"],
  ["EnergyShield", "Energy shield", "es"],
  ["Armour", "Armour", "armour"],
  ["Evasion", "Evasion", "evasion"],
  ["FireResist", "Fire resist", "fire res"],
  ["ColdResist", "Cold resist", "cold res"],
  ["LightningResist", "Lightning resist", "lightning res"],
  ["ChaosResist", "Chaos resist", "chaos res"],
];

export interface StatDiff {
  key: string;
  label: string;
  before: number;
  after: number;
  delta: number;
}

export interface BuildDiff {
  /** The slot the candidate went into, as PoB names it ("Helmet", "Ring 1"). */
  slot: string;
  name: string;
  /** The item that was there, by name, or undefined when the slot was empty. */
  replaced: string | undefined;
  /** Its own item text, so a paste that differs only in rolls still reads as a replacement. */
  replacedRaw: string | undefined;
  diffs: StatDiff[];
}

export interface BuildCompare {
  /** What PoB calls the pasted build, class and level. */
  name: string;
  diffs: StatDiff[];
}

/** A fractional change is noise from PoB's own float round-trip, not a real difference. */
function changed(before: number, after: number): boolean {
  return Math.abs(after - before) > Math.max(Math.abs(before), 1) * 1e-9;
}

/** Serialized: the engine holds one live build, so two comparisons at once would read each
 *  other's items. Each call waits for the previous one to put the build back. */
let queue: Promise<unknown> = Promise.resolve();

/** Puts a candidate item on the live build, reads the stats, puts the old one back. Never saves. */
export function compareAgainstBuild(itemText: string): Promise<BuildDiff> {
  return serialized(() => buildDiff(itemText));
}

/** One row of a batched comparison: either its diff or why it could not be measured. */
export interface BatchRow {
  diff?: BuildDiff;
  error?: string;
}

/** Compares many candidates in one pass, reporting each as it lands. Equipping the next one puts
 *  the previous back, so the build is restored once at the end: half the recalcs per row. */
export function compareAllAgainstBuild(
  itemTexts: readonly string[],
  onRow: (index: number, row: BatchRow) => void,
): Promise<void> {
  return serialized(() => buildDiffs(itemTexts, onRow));
}

/** Same queue as the item diff: importing a build replaces the one the next swap would restore. */
export function compareBuilds(codeOrXml: string): Promise<BuildCompare> {
  return serialized(() => buildCompare(codeOrXml));
}

function serialized<T>(run: () => Promise<T>): Promise<T> {
  const next = queue.then(run);
  queue = next.catch(() => undefined);
  return next;
}

async function buildCompare(codeOrXml: string): Promise<BuildCompare> {
  const mine = await engine.buildCode();
  const before = await engine.stats();
  try {
    const theirs = await engine.importBuild(codeOrXml);
    return {
      name: `${theirs.className ?? "build"} ${theirs.level ?? ""}`.trim(),
      diffs: statDiffs(before.stats, theirs.stats),
    };
  } finally {
    // Otherwise the pasted build becomes the one the planner edits.
    await engine.importBuild(mine);
  }
}

async function buildDiff(itemText: string): Promise<BuildDiff> {
  const before = await engine.items();
  const equipped = await engine.setItem(itemText);
  const previous = before.slots.find((slot) => slot.slot === equipped.slot)?.item;

  try {
    return {
      slot: equipped.slot,
      name: equipped.name,
      replaced: previous?.name,
      replacedRaw: previous?.raw,
      diffs: statDiffs(before.stats, equipped.stats),
    };
  } finally {
    // Restored even when the diff throws, or the live build keeps a candidate nobody wanted.
    await (previous?.raw === undefined
      ? engine.clearItem(equipped.slot)
      : engine.setItem(previous.raw, equipped.slot));
  }
}

async function buildDiffs(
  itemTexts: readonly string[],
  onRow: (index: number, row: BatchRow) => void,
): Promise<void> {
  const before = await engine.items();
  /** The slot every candidate goes into, and what was in it, so one restore undoes the batch. */
  let at: { slot: string; raw: string | undefined } | undefined;

  const restore = async (): Promise<void> => {
    if (at === undefined) return;
    await (at.raw === undefined ? engine.clearItem(at.slot) : engine.setItem(at.raw, at.slot));
  };

  const diffOf = (equipped: EquipResult): BuildDiff => {
    const previous = before.slots.find((slot) => slot.slot === equipped.slot)?.item;
    return {
      slot: equipped.slot,
      name: equipped.name,
      replaced: previous?.name,
      replacedRaw: previous?.raw,
      diffs: statDiffs(before.stats, equipped.stats),
    };
  };

  try {
    for (const [index, itemText] of itemTexts.entries()) {
      try {
        // Pinned to the first row's slot: another slot is another comparison, and PoB answers
        // with an error rather than a wrong number.
        const equipped = await engine.setItem(itemText, at?.slot);
        at ??= {
          slot: equipped.slot,
          raw: before.slots.find((slot) => slot.slot === equipped.slot)?.item?.raw,
        };
        onRow(index, { diff: diffOf(equipped) });
      } catch (err) {
        onRow(index, { error: err instanceof Error ? err.message : String(err) });
      }
    }
  } finally {
    // One restore for the whole batch, even when a row threw.
    await restore();
  }
}

/** Best first for one stat, unmeasured rows last. */
export function orderByDelta<T extends { id: string }>(
  rows: readonly T[],
  diffs: Readonly<Record<string, { result?: BuildDiff }>>,
  key: string,
): readonly T[] {
  const delta = (id: string) =>
    diffs[id]?.result?.diffs.find((row) => row.key === key)?.delta ?? -Infinity;
  return rows.toSorted((a, b) => {
    const left = delta(a.id);
    const right = delta(b.id);
    return left === right ? 0 : right > left ? 1 : -1;
  });
}

/** The stat a row shows when the user did not pick one: DPS first, since that is what the
 *  listing is for. A dps drop still wins over a resist gain, so the row cannot hide it. */
export function summaryDiff(rows: readonly StatDiff[]): StatDiff | undefined {
  return (
    rows.find((row) => row.key === "TotalDPS") ??
    rows.reduce<StatDiff | undefined>(
      (best, row) =>
        best === undefined || Math.abs(row.delta) > Math.abs(best.delta) ? row : best,
      undefined,
    )
  );
}

/** Only the stats that actually moved, so the table is the answer and not a wall of numbers. */
export function statDiffs(before: EngineStats, after: EngineStats): StatDiff[] {
  return DIFF_STATS.flatMap(([key, label]) => {
    const from = before[key];
    const to = after[key];
    if (from === undefined || to === undefined) return [];
    return changed(from, to) ? [{ key, label, before: from, after: to, delta: to - from }] : [];
  });
}
