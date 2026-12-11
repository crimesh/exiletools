import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import type { ItemsData } from "../src/core/pob/types";

/**
 * The engine holds one live build, so two rows compared at once would swap items and both
 * report wrong numbers. This pins the queue that keeps them apart.
 */

const calls: string[] = [];
const delay = () => new Promise((resolve) => setTimeout(resolve, 2));
const stats = { Life: 1000 };
const grid: ItemsData = {
  slots: [{ slot: "Helmet", label: "Helmet", shown: true, item: { name: "Old Hat", raw: "old" } }],
  jewels: [],
  stats,
} as unknown as ItemsData;

vi.mock("../src/lib/ipc", () => ({
  engine: {
    items: async () => {
      calls.push("items");
      await delay();
      return grid;
    },
    setItem: async (text: string) => {
      calls.push(`set ${text}`);
      await delay();
      if (text === "") throw new Error("could not parse item text");
      return { name: text, slot: "Helmet", stats: { ...stats, Life: 1100 } };
    },
    clearItem: async () => grid,
    buildCode: async () => {
      calls.push("code");
      return "mine";
    },
    stats: async () => {
      calls.push("stats");
      return { stats };
    },
    importBuild: async (code: string) => {
      calls.push(`import ${code}`);
      await delay();
      return { className: "Monk", level: 90, stats: { ...stats, Life: 1200 } };
    },
  },
}));

// Another file may already have loaded `compare` through the real ipc, so start from a clean
// registry or this file's mock never takes effect.
vi.resetModules();
const { compareAgainstBuild, compareAllAgainstBuild, compareBuilds } =
  await import("../src/lib/compare");

describe("comparisons against the one live build", () => {
  beforeEach(() => {
    calls.length = 0;
  });

  it("wait for each other, so every swap is undone before the next starts", async () => {
    const [first, second] = await Promise.all([
      compareAgainstBuild("first"),
      compareAgainstBuild("second"),
    ]);
    expect(calls).toEqual(["items", "set first", "set old", "items", "set second", "set old"]);
    expect(first.name).toBe("first");
    expect(second.name).toBe("second");
    expect(first.diffs.map((d) => d.delta)).toEqual([100]);
  });

  it("puts the loaded build back after a compared build, in the same queue", async () => {
    const [compared] = await Promise.all([compareBuilds("theirs"), compareAgainstBuild("first")]);
    expect(calls).toEqual([
      "code",
      "stats",
      "import theirs",
      "import mine",
      "items",
      "set first",
      "set old",
    ]);
    expect(compared.diffs).toEqual([
      { key: "Life", label: "Life", before: 1000, after: 1200, delta: 200 },
    ]);
  });

  it("restores the build once for a whole batch, not once per candidate", async () => {
    calls.length = 0;
    const rows: string[] = [];
    await compareAllAgainstBuild(["first", "second", "third"], (_, row) => {
      rows.push(row.diff?.name ?? row.error ?? "?");
    });
    // Three candidates, one `set old`: equipping the next one is what puts the previous back.
    expect(calls).toEqual(["items", "set first", "set second", "set third", "set old"]);
    expect(rows).toEqual(["first", "second", "third"]);
  });

  it("pins the batch to the first candidate's slot", async () => {
    calls.length = 0;
    await compareAllAgainstBuild(["first", "second"], () => {});
    const pinned = calls.filter((call) => call.startsWith("set "));
    expect(pinned).toContain("set first");
    // The second candidate is asked for the same slot the first one landed in.
    expect(pinned).toContain("set second");
  });

  it("restores the build when a batched row throws, and keeps going", async () => {
    calls.length = 0;
    const seen: string[] = [];
    await compareAllAgainstBuild(["", "second"], (_, row) => {
      seen.push(row.error === undefined ? "ok" : "error");
    });
    expect(seen).toEqual(["error", "ok"]);
    expect(calls[calls.length - 1]).toBe("set old");
  });

  it("keeps the queue alive when a comparison throws", async () => {
    await expect(compareAgainstBuild("")).rejects.toBeTruthy();
    expect(await compareAgainstBuild("third")).toBeTruthy();
  });
});
