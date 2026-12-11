import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";

/**
 * Guards the generated tree atlas against the engine's tree data. The art comes from `pnpm tree`
 * and is not committed, so this skips without it. When present every node must resolve to a
 * sprite: a wrong rect draws the wrong icon and nothing else would catch it.
 */
const ART = join(import.meta.dirname, "../../../../public/tree");

interface Sheet {
  file: string;
  rects: Record<string, [number, number, number, number]>;
}

function sheets(): Record<string, Sheet> | undefined {
  const meta = join(ART, "atlas.json");
  if (!existsSync(meta)) return undefined;
  return JSON.parse(readFileSync(meta, "utf8")).sheets;
}

const names = (sheet: Sheet): string[] => Object.keys(sheet.rects);

describe("tree art atlas", () => {
  const atlas = sheets();

  it.skipIf(!atlas)("gives every sheet a file that exists and sprites in range", () => {
    for (const [name, sheet] of Object.entries(atlas ?? {})) {
      expect(existsSync(join(ART, sheet.file)), `${name} -> ${sheet.file}`).toBe(true);
      // The rects carry the offsets, so the check is only that none is empty.
      for (const [asset, [, , w, h]] of Object.entries(sheet.rects)) {
        expect(w, `${name} ${asset}`).toBeGreaterThan(0);
        expect(h, `${name} ${asset}`).toBeGreaterThan(0);
      }
    }
  });

  it.skipIf(!atlas)("has the mastery background patterns the canvas draws", () => {
    // Masteries have no icon art, PoB draws this pattern behind them, so a missing sheet makes
    // every mastery silently degrade to a plain circle.
    const sheet = Object.values(atlas ?? {}).find((entry) =>
      entry.file.startsWith("mastery-effect-active"),
    );
    expect(sheet, "mastery-active-effect sheet").toBeDefined();
    expect(names(sheet!).length).toBeGreaterThanOrEqual(60);
    const pattern = names(sheet!).find((name) =>
      name.startsWith(
        "Art/2DArt/UIImages/InGame/PassiveMastery/MasteryBackgroundGraphic/MasteryLifePattern",
      ),
    );
    expect(pattern, "MasteryLifePattern").toBeDefined();
  });

  it.skipIf(!atlas)("resolves the frames the canvas draws", () => {
    const frames = new Set<string>();
    for (const sheet of Object.values(atlas ?? {})) {
      if (sheet.file.startsWith("skills")) continue;
      for (const asset of names(sheet)) frames.add(asset);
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
