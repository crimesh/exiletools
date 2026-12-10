import { create } from "zustand";
import { persist } from "zustand/middleware";

/** Local only, so this is the only copy. */
export interface HistoryEntry {
  id: string;
  /** Display name. Defaults to the item's name or base type. */
  label: string;
  /** The original clipboard text, so a re-check needs no in-game copy. */
  text: string;
  league: string;
  total: number;
  checkedAt: string;
  favorite: boolean;
  /** Earlier checks, oldest first, so a price can be seen moving. Holds no current `total`. */
  prices?: Array<{ total: number; at: string }>;
}

interface HistoryStore {
  entries: HistoryEntry[];
  add: (
    entry: Omit<HistoryEntry, "id" | "checkedAt" | "favorite" | "label" | "prices"> & {
      label?: string;
    },
  ) => void;
  rename: (id: string, label: string) => void;
  toggleFavorite: (id: string) => void;
  remove: (id: string) => void;
  clear: () => void;
}

/** A convenience list, not an archive. */
export const MAX_ENTRIES = 100;

/** Earlier checks kept per item. A dozen is a trend, more is a database nobody asked for. */
export const MAX_PRICES = 12;

/** A stable id from the item text, so re-checking updates rather than duplicates. */
function idFor(text: string): string {
  let hash = 5381;
  for (let i = 0; i < text.length; i++) hash = ((hash << 5) + hash + text.charCodeAt(i)) | 0;
  return (hash >>> 0).toString(36);
}

export const useHistory = create<HistoryStore>()(
  persist(
    (set) => ({
      entries: [],
      add: ({ text, league, total, label }) =>
        set((state) => {
          const id = idFor(text);
          const existing = state.entries.find((entry) => entry.id === id);
          const checkedAt = new Date().toISOString();
          // An unchanged count is the same check twice, not a data point.
          const earlier =
            existing !== undefined && existing.total !== total
              ? [...(existing.prices ?? []), { total: existing.total, at: existing.checkedAt }]
              : (existing?.prices ?? []);
          const next: HistoryEntry = {
            id,
            label: label ?? existing?.label ?? firstLine(text),
            text,
            league,
            total,
            checkedAt,
            favorite: existing?.favorite ?? false,
            prices: earlier.slice(-MAX_PRICES),
          };
          return {
            entries: [next, ...state.entries.filter((entry) => entry.id !== id)].slice(
              0,
              MAX_ENTRIES,
            ),
          };
        }),
      rename: (id, label) =>
        set((state) => ({
          entries: state.entries.map((entry) => (entry.id === id ? { ...entry, label } : entry)),
        })),
      toggleFavorite: (id) =>
        set((state) => ({
          entries: state.entries.map((entry) =>
            entry.id === id ? { ...entry, favorite: !entry.favorite } : entry,
          ),
        })),
      remove: (id) =>
        set((state) => ({ entries: state.entries.filter((entry) => entry.id !== id) })),
      clear: () => set({ entries: [] }),
    }),
    {
      name: "exiletools.history",
      // v1 had no `prices`. A stored entry keeps its numbers and has none.
      version: 1,
    },
  ),
);

/** First non-header line, the best label without parsing the whole item. */
export function firstLine(text: string): string {
  const line = text
    .split("\n")
    .map((part) => part.trim())
    .find(
      (part) => part !== "" && !/^(Item Class|Rarity|--------):/.test(part) && !/^-+$/.test(part),
    );
  return line ?? "unknown item";
}
