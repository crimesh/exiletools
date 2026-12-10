import { readFileSync } from "node:fs";
import { describe, expect, it } from "vite-plus/test";
import { LATEST_TREE } from "./latestTree";

/**
 * The canvas draws an ascendancy node from frame names in the tree data and draws nothing when
 * one is missing from the atlas. Tree data comes from `pnpm tree`, so this catches drift.
 */
const atlas = JSON.parse(
  readFileSync(new URL("../public/tree/atlas.json", import.meta.url), "utf8"),
) as {
  sheets: Record<string, { index: Record<string, number> }>;
};
const FRAME = /^[A-Za-z' ]+Frame(?:Small|Large)(?:Normal|CanAllocate|Allocated)$/;

describe("frame atlas", () => {
  const names = new Set(Object.values(atlas.sheets).flatMap((sheet) => Object.keys(sheet.index)));

  it("has every ascendancy frame the tree data names", () => {
    // Read from the staged tree, the same file the app boots with.
    const tree = readFileSync(
      new URL(
        `../src-tauri/resources/pob-engine/pob/src/TreeData/${LATEST_TREE}/tree.lua`,
        import.meta.url,
      ),
      "utf8",
    );
    const wanted = new Set<string>();
    for (const block of tree.matchAll(/nodeOverlay=\{([^}]*)\}/g)) {
      for (const name of block[1]?.matchAll(/"([^"]+)"/g) ?? []) {
        if (FRAME.test(name[1] ?? "")) wanted.add(name[1] ?? "");
      }
    }
    expect(wanted.size).toBeGreaterThan(100);
    expect([...wanted].filter((name) => !names.has(name))).toEqual([]);
  });
});
