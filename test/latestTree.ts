import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * Newest tree the vendored PoB ships, from its own `GameVersions.lua`.
 *
 * Read from the vendor, so a bump needs no test edit.
 */
const list = /treeVersionList\s*=\s*\{([^}]*)\}/.exec(
  readFileSync(new URL("../vendor/pob/src/GameVersions.lua", import.meta.url), "utf8"),
)?.[1];

export const TREE_VERSIONS: string[] = [...(list ?? "").matchAll(/"([^"]+)"/g)].map(
  (match) => match[1] ?? "",
);

/** Newest tree, `latestTreeVersion` in PoB's own terms. */
export const LATEST_TREE = TREE_VERSIONS.at(-1) ?? "";

const TREEDATA = join(import.meta.dirname, "../vendor/pob/src/TreeData");

/**
 * A tree's data as an object. Read through LuaJIT itself (the engine tests need it too), so this is
 * the same table PoB loads rather than a hand-written parser's guess.
 */
export function readTree(version: string): Record<string, unknown> | undefined {
  const lua = join(TREEDATA, version, "tree.lua");
  if (!existsSync(lua)) return undefined;
  try {
    return JSON.parse(
      execFileSync(
        "luajit",
        [
          "-e",
          `package.path = ${JSON.stringify(join(import.meta.dirname, "../vendor/pob/runtime/lua"))} .. "/?.lua;" .. package.path
           local json = require("dkjson")
           io.write(json.encode(dofile(${JSON.stringify(lua)}), { keyorder = nil }))`,
        ],
        { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
      ),
    );
  } catch {
    return undefined;
  }
}
