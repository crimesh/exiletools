import { create } from "zustand";
import { compareAgainstBuild, compareAllAgainstBuild, type BuildDiff } from "../lib/compare";

export interface RowDiff {
  /** In flight, so the row can say so and refuse a second click. */
  pending?: boolean;
  result?: BuildDiff;
  error?: string;
}

interface DiffStore {
  /** One per row, keyed by listing id, so several can be read at once. */
  diffs: Readonly<Record<string, RowDiff>>;
  toggle: (itemText: string, id: string) => void;
  /** Every row on screen. The engine queue serialises them into one long wait. */
  compareAll: (rows: ReadonlyArray<{ id: string; itemText: string }>) => void;
  clear: () => void;
}

async function run(id: string, itemText: string): Promise<void> {
  // Pending and measured rows are skipped so compare all resumes. A failed row retries here.
  const existing = useBuildDiffs.getState().diffs[id];
  if (existing?.pending === true || existing?.result !== undefined) return;
  const put = (diff: RowDiff) =>
    useBuildDiffs.setState((state) => ({ diffs: { ...state.diffs, [id]: diff } }));
  put({ pending: true });
  try {
    put({ result: await compareAgainstBuild(itemText) });
  } catch (err) {
    put({ error: err instanceof Error ? err.message : String(err) });
  }
}

/** Not persisted, a diff belongs to the rows on screen. */
export const useBuildDiffs = create<DiffStore>((set, get) => ({
  diffs: {},
  toggle: (itemText, id) => {
    const current = get().diffs;
    if (current[id] === undefined) {
      void run(id, itemText);
      return;
    }
    const diffs = { ...current };
    delete diffs[id];
    set({ diffs });
  },
  compareAll: (rows) => {
    // One batch, so the build is put back once rather than after every row.
    const wanted = rows.filter((row) => {
      const existing = get().diffs[row.id];
      return existing?.pending !== true && existing?.result === undefined;
    });
    if (wanted.length === 0) return;
    const put = (id: string, diff: RowDiff) =>
      set((state) => ({ diffs: { ...state.diffs, [id]: diff } }));
    for (const row of wanted) put(row.id, { pending: true });
    void compareAllAgainstBuild(
      wanted.map((row) => row.itemText),
      (index, row) => {
        const id = wanted[index]?.id;
        if (id !== undefined)
          put(
            id,
            row.diff === undefined
              ? { error: row.error ?? "comparison failed" }
              : { result: row.diff },
          );
      },
    ).catch(() => {
      // Anything the batch never reported (engine died) stays unmeasured so a retry picks it up.
      for (const row of wanted) {
        if (get().diffs[row.id]?.result === undefined && get().diffs[row.id]?.error === undefined) {
          put(row.id, {});
        }
      }
    });
  },
  clear: () => set({ diffs: {} }),
}));
