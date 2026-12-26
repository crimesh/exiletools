import { describe, expect, it } from "vite-plus/test";
import { ICONS, LABELS, moveItem, railOrder, RAIL_IDS, TITLES } from "../src/lib/rail";

describe("railOrder", () => {
  it("shows the default order when nothing is saved", () => {
    expect(railOrder([])).toEqual([...RAIL_IDS]);
  });

  it("defaults craft fourth, before the planner", () => {
    expect(railOrder([]).slice(0, 5)).toEqual(["price", "economy", "flips", "craft", "waystone"]);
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
      "craft",
      "waystone",
      "planner",
      "session",
      "history",
    ]);
  });

  it("drops a screen this build no longer has", () => {
    expect(railOrder(["ghost", "price", "economy"])).toEqual([
      "price",
      "economy",
      "flips",
      "craft",
      "waystone",
      "planner",
      "session",
      "history",
    ]);
  });

  it("never shows one twice", () => {
    expect(railOrder(["price", "price", "flips"])).toHaveLength(RAIL_IDS.length);
  });

  it("narrows a browser's rail to what a browser can run", () => {
    expect(railOrder([], true)).toEqual(["economy", "flips", "craft", "waystone", "planner"]);
  });

  it("drops a desktop-only screen from a browser's saved order", () => {
    expect(railOrder(["session", "price", "flips"], true)).toEqual([
      "flips",
      "economy",
      "craft",
      "waystone",
      "planner",
    ]);
  });
});

describe("moveItem", () => {
  it("moves economy onto flips, which puts economy where flips was", () => {
    const swapped = moveItem(railOrder([]), "economy", "flips");
    expect(swapped.slice(0, 3)).toEqual(["price", "flips", "economy"]);
  });

  it("moves backwards as well", () => {
    expect(moveItem(railOrder([]), "history", "price")[0]).toBe("history");
  });

  it("is a no-op onto itself, and keeps the list when it does nothing", () => {
    const order = railOrder([]);
    expect(moveItem(order, "flips", "flips")).toEqual(order);
  });
});

describe("screen records", () => {
  it("names every screen the rail can show, plus settings", () => {
    for (const id of [...RAIL_IDS, "settings"] as const) {
      expect(ICONS[id]).toMatch(/^M/);
      expect(LABELS[id]).not.toBe("");
      expect(TITLES[id]).not.toBe("");
    }
  });
});
