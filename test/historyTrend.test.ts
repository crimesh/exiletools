import { describe, expect, it } from "vite-plus/test";
import { moved, trend } from "../src/features/history/HistoryScreen";
import type { HistoryEntry } from "../src/store/history";

function entry(total: number, earlier: number[] = []): HistoryEntry {
  return {
    id: "x",
    label: "ring",
    text: "t",
    league: "L",
    total,
    checkedAt: "2026-12-01T00:00:00.000Z",
    favorite: false,
    ...(earlier.length === 0
      ? {}
      : { prices: earlier.map((price) => ({ total: price, at: "2026-11-30T00:00:00.000Z" })) }),
  };
}

describe("history trend", () => {
  it("puts the current total last", () => {
    expect(trend(entry(4, [3, 5]))).toEqual([3, 5, 4]);
  });

  it("has nothing to draw on a first check", () => {
    expect(moved(entry(4))).toBe(false);
    expect(moved(entry(4, [4]))).toBe(false);
  });

  it("wants three points and a real change", () => {
    expect(moved(entry(4, [4, 4]))).toBe(false);
    expect(moved(entry(4, [3, 5]))).toBe(true);
  });
});
