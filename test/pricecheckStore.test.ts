import { beforeEach, describe, expect, it } from "vite-plus/test";

import { usePriceCheck } from "../src/store/pricecheck";
import type { Listing } from "../src/core/trade";

const LISTING = { id: "one", price: { amount: 3, currency: "exalted" } } as Listing;

beforeEach(() => {
  usePriceCheck.getState().reset();
});

describe("what the price check keeps on screen", () => {
  it("drops the last item and its prices when a search fails", () => {
    usePriceCheck.getState().start();
    usePriceCheck
      .getState()
      .succeed({ listings: [LISTING], total: 1, league: "Standard", queryId: "q1" });
    usePriceCheck.getState().fail("search: HTTP 400 unknown item base type");

    const state = usePriceCheck.getState();
    // Rows from the previous item would read as the failed item's prices.
    expect(state.listings).toEqual([]);
    expect(state.total).toBe(0);
    expect(state.item).toBeUndefined();
    expect(state.plan).toBeUndefined();
    expect(state.queryId).toBeUndefined();
    expect(state.error).toBe("search: HTTP 400 unknown item base type");
    expect(state.state).toBe("error");
  });

  it("drops the rows of the last item when a new paste waits for its search", () => {
    usePriceCheck
      .getState()
      .succeed({ listings: [LISTING], total: 1, league: "Standard", queryId: "q1" });
    usePriceCheck.getState().forget();

    const state = usePriceCheck.getState();
    // The old item's prices under the new text would read as its prices.
    expect(state.listings).toEqual([]);
    expect(state.total).toBe(0);
    expect(state.queryId).toBeUndefined();
    expect(state.state).toBe("idle");
    // The text is the caller's, not the store's to drop.
    expect(state.error).toBeUndefined();
  });

  it("clears the error once a search succeeds", () => {
    usePriceCheck.getState().fail("clipboard: empty");
    usePriceCheck
      .getState()
      .succeed({ listings: [LISTING], total: 1, league: "Standard", queryId: "q1" });
    expect(usePriceCheck.getState().error).toBeUndefined();
    expect(usePriceCheck.getState().listings).toHaveLength(1);
  });
});

describe("a new text", () => {
  it("starts from no filters, whichever way it arrived", () => {
    usePriceCheck.getState().setOff(new Set(["+18% to Fire Resistance"]));
    usePriceCheck.getState().setText("Item Class: Boots");
    expect(usePriceCheck.getState().off.size).toBe(0);
    expect(usePriceCheck.getState().rawText).toBe("Item Class: Boots");
  });
});

describe("loading more of the same search", () => {
  it("appends a page and leaves the search's total alone", () => {
    const second = { ...LISTING, id: "two", price: { amount: 7, currency: "exalted" } };
    usePriceCheck.getState().succeed({
      listings: [LISTING],
      ids: ["one", "two"],
      total: 12,
      league: "Standard",
      queryId: "q1",
    });
    usePriceCheck.getState().more([second]);

    const state = usePriceCheck.getState();
    expect(state.listings.map((listing) => listing.id)).toEqual(["one", "two"]);
    // Total is what the search found, not what has been fetched.
    expect(state.total).toBe(12);
    expect(state.state).toBe("done");
  });

  it("forgets the ids with the rows when a search fails", () => {
    usePriceCheck
      .getState()
      .succeed({ listings: [LISTING], ids: ["one"], total: 1, queryId: "q1" });
    usePriceCheck.getState().fail("fetch: HTTP 429");
    expect(usePriceCheck.getState().ids).toEqual([]);
  });
});
