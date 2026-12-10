import { describe, expect, it } from "vite-plus/test";
import type { EngineStats } from "../src/core/pob/types";
import { orderByDelta, statDiffs, summaryDiff } from "../src/lib/compare";

const before: EngineStats = { TotalDPS: 1000, Life: 2000, Armour: 500, FireResist: -20 };

describe("item-versus-build diff", () => {
  it("reports only the stats that moved, with signed deltas", () => {
    const after: EngineStats = { TotalDPS: 1120.5, Life: 2000, Armour: 500, FireResist: 15 };
    expect(statDiffs(before, after)).toEqual([
      { key: "TotalDPS", label: "Total DPS", before: 1000, after: 1120.5, delta: 120.5 },
      { key: "FireResist", label: "Fire resist", before: -20, after: 15, delta: 35 },
    ]);
  });

  it("ignores float noise from the engine round-trip", () => {
    // PoB rounds to six places, so a stat that did not change can come back a ulp off.
    const after: EngineStats = { ...before, TotalDPS: 1000.0000001 };
    expect(statDiffs(before, after)).toEqual([]);
  });

  it("skips stats the engine did not report", () => {
    const after: EngineStats = { TotalDPS: 900 };
    expect(statDiffs(before, after).map((d) => d.key)).toEqual(["TotalDPS"]);
  });

  it("keeps a stat that drops to zero", () => {
    const after: EngineStats = { ...before, Armour: 0 };
    expect(statDiffs(before, after)).toEqual([
      { key: "Armour", label: "Armour", before: 500, after: 0, delta: -500 },
    ]);
  });
});

describe("choosing the summary stat", () => {
  it("prefers a dps drop over a bigger gain elsewhere", () => {
    const after: EngineStats = { ...before, TotalDPS: 900, FireResist: 40 };
    expect(summaryDiff(statDiffs(before, after))?.key).toBe("TotalDPS");
  });

  it("falls back to the largest move when the dps did not move", () => {
    const after: EngineStats = { ...before, FireResist: 40 };
    expect(summaryDiff(statDiffs(before, after))?.key).toBe("FireResist");
  });

  it("has nothing to show when nothing moved", () => {
    expect(summaryDiff(statDiffs(before, { ...before }))).toBeUndefined();
  });
});

describe("ordering rows by a delta", () => {
  const rows = [{ id: "a" }, { id: "b" }, { id: "c" }];
  const diffs = {
    a: {
      result: {
        slot: "Ring 1",
        name: "a",
        replaced: undefined,
        replacedRaw: undefined,
        diffs: [{ key: "Life", label: "Life", before: 1, after: 1, delta: 5 }],
      },
    },
    b: {
      result: {
        slot: "Ring 1",
        name: "b",
        replaced: undefined,
        replacedRaw: undefined,
        diffs: [{ key: "Life", label: "Life", before: 1, after: 1, delta: 40 }],
      },
    },
  };

  it("puts the biggest gain first and the unmeasured last", () => {
    expect(orderByDelta(rows, diffs, "Life").map((row) => row.id)).toEqual(["b", "a", "c"]);
  });

  it("treats a row without that stat as unmeasured, not as zero", () => {
    expect(orderByDelta(rows, diffs, "TotalDPS").map((row) => row.id)).toEqual(["a", "b", "c"]);
  });
});
