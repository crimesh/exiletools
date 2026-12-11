import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vite-plus/test";
import { LATEST_TREE } from "./latestTree";

/**
 * The canvas draws a node from frame names in the tree data and draws nothing when one is missing
 * from the atlas. The atlas comes from `pnpm tree` and is not committed, so this skips without it.
 * When present, every frame the tree names must be in the atlas.
 */
const ATLAS = "public/tree/atlas.json";
const atlas = existsSync(ATLAS)
  ? (JSON.parse(readFileSync(ATLAS, "utf8")) as {
      sheets: Record<string, { rects: Record<string, unknown> }>;
    })
  : undefined;

describe("frame atlas", () => {
  const names = new Set(
    Object.values(atlas?.sheets ?? {}).flatMap((sheet) => Object.keys(sheet.rects)),
  );

  it.skipIf(!atlas)("has every frame the tree data names", () => {
    const tree = readFileSync(`vendor/pob/src/TreeData/${LATEST_TREE}/tree.lua`, "utf8");
    // Every overlay block names a frame three ways, quoted or bare depending on the export.
    const wanted = new Set(
      [...tree.matchAll(/\b(?:alloc|path|unalloc)=(?:"([^"]+)"|(\w+))/g)].map(
        (match) => match[1] ?? match[2] ?? "",
      ),
    );
    expect(wanted.size).toBeGreaterThan(20);
    expect([...wanted].filter((name) => !names.has(name))).toEqual([]);
  });
});
