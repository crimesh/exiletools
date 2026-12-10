import { readFileSync } from "node:fs";
import { describe, expect, it } from "vite-plus/test";
import { LATEST_TREE } from "./latestTree";

/**
 * Lists whatever the tree reports a recipe for, so a dropped recipe shows as a missing entry.
 * The anoint art is the marker, not the oils: some plain notables carry a recipe too.
 */
const tree = readFileSync(
  new URL(
    `../src-tauri/resources/pob-engine/pob/src/TreeData/${LATEST_TREE}/tree.lua`,
    import.meta.url,
  ),
  "utf8",
);

describe("anoint notables in the tree data", () => {
  const nodes = [...tree.matchAll(/\[(\d+)\]=\{([\s\S]*?)\n\t\t\}/g)]
    .map((match) => match[2] ?? "")
    .filter((body) => body.includes("anointpassiveskillscreen"));
  const anoints = nodes.map((body) => ({
    name: /name="([^"]+)"/.exec(body)?.[1] ?? "",
    oils: [...(/recipe=\{([^}]*)\}/.exec(body)?.[1] ?? "").matchAll(/"([^"]+)"/g)].map(
      (oil) => oil[1] ?? "",
    ),
  }));

  it("are named nodes, one per anointable frame", () => {
    expect(anoints).toHaveLength(16);
    expect(anoints.filter((anoint) => anoint.name === "")).toEqual([]);
    expect(anoints.map((anoint) => anoint.name)).toContain("Paragon");
  });

  it("each need exactly three oils", () => {
    expect(anoints.filter((anoint) => anoint.oils.length !== 3)).toEqual([]);
  });
});
