import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vite-plus/test";
import { LATEST_TREE } from "./latestTree";

/**
 * The canvas draws an ascendancy node from frame names in the tree data and draws nothing when
 * one is missing from the atlas. The atlas comes from `pnpm tree` and is not committed, so this
 * skips without it. When present, every frame the tree names must be in the atlas.
 */
const ATLAS = "public/tree/atlas.json";
const atlas = existsSync(ATLAS)
  ? (JSON.parse(readFileSync(ATLAS, "utf8")) as {
      sheets: Record<string, { index: Record<string, number> }>;
    })
  : undefined;
const FRAME = /^[A-Za-z' ]+Frame(?:Small|Large)(?:Normal|CanAllocate|Allocated)$/;

describe("frame atlas", () => {
  const names = new Set(
    Object.values(atlas?.sheets ?? {}).flatMap((sheet) => Object.keys(sheet.index)),
  );

  it.skipIf(!atlas)("has every ascendancy frame the tree data names", () => {
    const tree = readFileSync(`vendor/pob/src/TreeData/${LATEST_TREE}/tree.lua`, "utf8");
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
