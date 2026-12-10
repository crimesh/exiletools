import { describe, expect, it } from "vite-plus/test";
import { moveItem, railOrder, RAIL_IDS } from "../src/lib/rail";

describe("railOrder", () => {
  it("shows the default order when nothing is saved", () => {
    expect(railOrder([])).toEqual([...RAIL_IDS]);
  });

  it("defaults craft third, before the planner", () => {
    expect(railOrder([]).slice(0, 4)).toEqual(["price", "waystone", "craft", "planner"]);
  });

  it("keeps a saved order", () => {
    const swapped = [
      "price",
      "waystone",
      "planner",
      "flips",
      "economy",
      "craft",
      "session",
      "history",
    ];
    expect(railOrder(swapped)).toEqual(swapped);
  });

  it("appends a screen this build added, instead of hiding it", () => {
    expect(railOrder(["flips", "economy"])).toEqual([
      "flips",
      "economy",
      "price",
      "waystone",
      "craft",
      "planner",
      "session",
      "history",
    ]);
  });

  it("drops a screen this build no longer has", () => {
    expect(railOrder(["ghost", "price", "economy"])).toEqual([
      "price",
      "economy",
      "waystone",
      "craft",
      "planner",
      "flips",
      "session",
      "history",
    ]);
  });

  it("never shows one twice", () => {
    expect(railOrder(["price", "price", "flips"])).toHaveLength(RAIL_IDS.length);
  });
});

describe("moveItem", () => {
  it("moves economy onto flips, which puts economy where flips was", () => {
    const swapped = moveItem(railOrder([]), "economy", "flips");
    expect(swapped.slice(3, 6)).toEqual(["planner", "flips", "economy"]);
  });

  it("moves backwards as well", () => {
    expect(moveItem(railOrder([]), "history", "price")[0]).toBe("history");
  });

  it("is a no-op onto itself, and keeps the list when it does nothing", () => {
    const order = railOrder([]);
    expect(moveItem(order, "flips", "flips")).toEqual(order);
  });
});
