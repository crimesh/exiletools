import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";

/**
 * Guards the generated tree atlas against the engine's tree data. The art comes from `pnpm tree`
 * and is not committed, so this skips without it. When present every node must resolve to a cell:
 * a wrong slice index draws the wrong icon and nothing else would catch it.
 */
const ART = join(import.meta.dirname, "../../../../public/tree");

interface Sheet {
  file: string;
  cellWidth: number;
  cellHeight: number;
  cols: number;
  slices: number;
  index: Record<string, number>;
}

function sheets(): Record<string, Sheet> | undefined {
  const meta = join(ART, "atlas.json");
  if (!existsSync(meta)) return undefined;
  return JSON.parse(readFileSync(meta, "utf8")).sheets;
}

describe("tree art atlas", () => {
  const atlas = sheets();

  it.skipIf(!atlas)("gives every sheet a file that exists and indices in range", () => {
    for (const [name, sheet] of Object.entries(atlas ?? {})) {
      expect(existsSync(join(ART, sheet.file)), `${name} -> ${sheet.file}`).toBe(true);
      for (const [asset, slice] of Object.entries(sheet.index)) {
        // tree.json is 1-based, so a valid slice is 1..cols*rows.
        expect(slice, `${name} ${asset}`).toBeGreaterThanOrEqual(1);
        expect(slice, `${name} ${asset}`).toBeLessThanOrEqual(
          sheet.cols * Math.ceil(Object.keys(sheet.index).length / sheet.cols),
        );
      }
    }
  });

  it.skipIf(!atlas)("has the mastery background patterns the canvas draws", () => {
    // Masteries have no icon art, PoB draws this pattern behind them, so a missing sheet makes
    // every mastery silently degrade to a plain circle.
    const sheet = (atlas ?? {})["mastery-active-effect_776_768_BC7"];
    expect(sheet, "mastery-active-effect sheet").toBeDefined();
    expect(sheet!.slices).toBeGreaterThanOrEqual(60);
    const pattern =
      "Art/2DArt/UIImages/InGame/PassiveMastery/MasteryBackgroundGraphic/MasteryLifePattern";
    expect(sheet!.index[pattern], pattern).toBeGreaterThan(0);
  });

  it.skipIf(!atlas)("resolves the frames the canvas draws", () => {
    const frames = new Set<string>();
    for (const sheet of Object.values(atlas ?? {})) {
      if (sheet.file.startsWith("skills_")) continue;
      for (const asset of Object.keys(sheet.index)) frames.add(asset);
    }
    for (const frame of [
      "PSSkillFrame",
      "PSSkillFrameActive",
      "PSSkillFrameHighlighted",
      "NotableFrameUnallocated",
      "NotableFrameAllocated",
      "KeystoneFrameUnallocated",
      "JewelFrameUnallocated",
      "JewelFrameAllocated",
    ]) {
      expect(frames.has(frame), frame).toBe(true);
    }
  });
});
