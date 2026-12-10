import type { HistoryEntry } from "../store/history";

/** Two checks this close together were one shopping session, not two separate visits. */
const SESSION_WINDOW_MS = 15 * 60 * 1000;

/** What else was checked around this item. History keeps one row per item text, so this is a
 *  time window, not a co-occurrence count. It infers nothing about the trade data. */
export function sameSession(
  entries: readonly HistoryEntry[],
  text: string,
  windowMs = SESSION_WINDOW_MS,
): HistoryEntry[] {
  const mine = entries.find((entry) => entry.text === text);
  if (mine === undefined) return [];
  const at = Date.parse(mine.checkedAt);
  return entries
    .filter(
      (entry) => entry.text !== text && Math.abs(Date.parse(entry.checkedAt) - at) <= windowMs,
    )
    .sort((a, b) => Math.abs(Date.parse(a.checkedAt) - at) - Math.abs(Date.parse(b.checkedAt) - at))
    .slice(0, 5);
}
