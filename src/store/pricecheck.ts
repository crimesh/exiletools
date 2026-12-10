import { create } from "zustand";
import type { Listing, ParsedItem, QueryPlan } from "../../src/core/trade";

export type CheckState = "idle" | "parsing" | "searching" | "done" | "error";

interface PriceCheckStore {
  rawText: string;
  item: ParsedItem | undefined;
  plan: QueryPlan | undefined;
  listings: Listing[];
  total: number;
  /** A pasted search URL carries its own league. */
  league: string | undefined;
  /** Reopens the same listings on the site. Absent for a currency, which has no search. */
  queryId: string | undefined;
  /** Every id the search returned, so the next page can be fetched from the same query. */
  ids: string[];
  state: CheckState;
  error: string | undefined;
  /** Set when the clipboard text is not an item at all. */
  notAnItem: boolean;
  relaxed: boolean;
  /** By mod line, left out of the search, or which candidate stat to use. Reset per item. */
  off: ReadonlySet<string>;
  pick: Readonly<Record<string, number>>;
  /** Absent uses the item's roll, `''` clears the bound so only the mod itself is asked for. */
  bounds: Readonly<Record<string, { min?: number | ""; max?: number | "" }>>;
  /** Property filters the user switched off. */
  propsOff: ReadonlySet<string>;
  setOff: (off: ReadonlySet<string>) => void;
  setPick: (pick: Readonly<Record<string, number>>) => void;
  setBounds: (line: string, bound: { min?: number | ""; max?: number | "" } | undefined) => void;
  setPropsOff: (keys: ReadonlySet<string>) => void;
  setText: (text: string) => void;
  /** Item and query built without a search, so both windows show mods before a slot is spent. */
  planned: (payload: { item: ParsedItem; plan: QueryPlan }) => void;
  start: () => void;
  /** Absent when the listings came from a pasted search URL, which carries its own filters. */
  succeed: (payload: {
    item?: ParsedItem | undefined;
    plan?: QueryPlan | undefined;
    listings: Listing[];
    total: number;
    league?: string | undefined;
    /** Absent for a currency, the exchange answers instead of a search. */
    queryId?: string | undefined;
    /** Absent for a pasted trade URL older than this field, which simply has no more pages. */
    ids?: string[] | undefined;
    relaxed?: boolean;
  }) => void;
  /** Appends one more page to the rows on screen. `total` stays the search's own count. */
  more: (listings: Listing[]) => void;
  /** Drops the rows, keeps the text: a new paste must not show the old item's prices. */
  forget: () => void;
  fail: (message: string) => void;
  reset: () => void;
}

const empty = () => ({
  rawText: "",
  item: undefined,
  plan: undefined,
  listings: [] as Listing[],
  total: 0,
  league: undefined,
  queryId: undefined,
  ids: [] as string[],
  state: "idle" as CheckState,
  error: undefined,
  notAnItem: false,
  relaxed: false,
  off: new Set<string>(),
  pick: {},
  bounds: {},
  propsOff: new Set<string>(),
});

export const usePriceCheck = create<PriceCheckStore>((set) => ({
  ...empty(),
  setPropsOff: (propsOff) => set({ propsOff }),
  setOff: (off) => set({ off }),
  setPick: (pick) => set({ pick }),
  setBounds: (line, bound) =>
    set((state) => {
      const bounds = { ...state.bounds };
      if (bound === undefined) delete bounds[line];
      else bounds[line] = bound;
      return { bounds };
    }),
  setText: (rawText) =>
    set({
      rawText,
      notAnItem: false,
      error: undefined,
      off: new Set<string>(),
      pick: {},
      bounds: {},
      propsOff: new Set<string>(),
    }),
  planned: ({ item, plan }) => set({ item, plan }),
  start: () => set({ state: "parsing", error: undefined, notAnItem: false }),
  // `error: undefined` matters, a failed search must not show its message under new listings.
  succeed: ({ item, plan, listings, total, league, queryId, ids = [], relaxed = false }) =>
    set({
      item,
      plan,
      listings,
      total,
      league,
      queryId,
      ids,
      relaxed,
      state: "done",
      error: undefined,
      notAnItem: false,
    }),
  more: (listings) => set((state) => ({ listings: [...state.listings, ...listings] })),
  forget: () =>
    set({
      item: undefined,
      plan: undefined,
      listings: [],
      total: 0,
      queryId: undefined,
      ids: [],
      state: "idle",
      error: undefined,
      relaxed: false,
    }),
  // Stale rows under the error read as that item's prices, so a failure drops them too.
  fail: (error) =>
    set({
      state: "error",
      error,
      item: undefined,
      plan: undefined,
      listings: [],
      total: 0,
      queryId: undefined,
      ids: [],
    }),
  reset: () => set(empty()),
}));
