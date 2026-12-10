import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import type { restore as Restore, snapshot as Snapshot } from "../src/lib/backup";

// The stores read `window.localStorage` at module load, so the fake must exist and each test
// imports fresh. Nothing here touches the network or engine.
function fakeStorage(): Map<string, string> {
  const cells = new Map<string, string>();
  const localStorage = {
    getItem: (key: string) => cells.get(key) ?? null,
    setItem: (key: string, value: string) => void cells.set(key, value),
    removeItem: (key: string) => void cells.delete(key),
  };
  (globalThis as { localStorage?: unknown }).localStorage = localStorage;
  (globalThis as { window?: unknown }).window = { localStorage };
  return cells;
}

function envelope(state: unknown): string {
  return JSON.stringify({ state, version: 0 });
}

let cells: Map<string, string>;
let snapshot: typeof Snapshot;
let restore: typeof Restore;

beforeEach(async () => {
  cells = fakeStorage();
  vi.resetModules();
  ({ snapshot, restore } = await import("../src/lib/backup"));
});

describe("backup", () => {
  it("exports every store present, excluding empty ones", () => {
    cells.set("exiletools.builds", envelope({ builds: [{ id: "a" }], activeId: "a" }));
    cells.set("exiletools.settings", envelope({ league: "Forbidden Rites" }));
    const bak = snapshot();
    expect(Object.keys(bak.stores).sort()).toEqual(["exiletools.builds", "exiletools.settings"]);
    // zustand's own envelope, verbatim: snapshot moves stores, it does not reinterpret them.
    expect(JSON.parse(bak.stores["exiletools.builds"] ?? "")).toEqual({
      state: { builds: [{ id: "a" }], activeId: "a" },
      version: 0,
    });
  });

  it("roundtrips an export back into the same cells", async () => {
    const settings = envelope({ league: "Forbidden Rites" });
    const builds = envelope({ builds: [], activeId: undefined });
    cells.set("exiletools.settings", settings);
    cells.set("exiletools.builds", builds);
    const raw = JSON.stringify(snapshot());
    cells.clear();
    const { restored, skipped } = await restore(raw);
    expect(skipped).toEqual([]);
    expect(restored.sort()).toEqual(["exiletools.builds", "exiletools.settings"]);
    expect(cells.get("exiletools.settings")).toBe(settings);
    expect(cells.get("exiletools.builds")).toBe(builds);
  });

  it("skips a store whose value this build cannot read, and keeps the rest", async () => {
    const raw = JSON.stringify({
      version: 1,
      stores: {
        "exiletools.settings": "{not json",
        "exiletools.builds": envelope({ builds: [] }),
      },
    });
    const { restored, skipped } = await restore(raw);
    expect(restored).toEqual(["exiletools.builds"]);
    expect(skipped).toEqual(["exiletools.settings"]);
    expect(cells.get("exiletools.settings")).toBeUndefined();
  });

  it("refuses an unknown version instead of guessing at its shape", async () => {
    const raw = JSON.stringify({ version: 2, stores: {} });
    await expect(restore(raw)).rejects.toThrow("unknown backup version: 2");
  });

  it("refuses a file that is not a backup", async () => {
    await expect(restore("not json")).rejects.toThrow("not a JSON file");
    await expect(restore("null")).rejects.toThrow("not a backup file");
    await expect(restore(JSON.stringify({ version: 1 }))).rejects.toThrow("no stores in this file");
  });
});
