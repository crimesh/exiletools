import { readFileSync } from "node:fs";

/**
 * Newest tree the vendored PoB ships, from its own `GameVersions.lua`.
 *
 * Read from the vendor, so a bump (0_5 -> 1_0) needs no test edit. The previous version is pinned
 * in the same place, because a conversion test needs two trees.
 */
const list = /treeVersionList\s*=\s*\{([^}]*)\}/.exec(
  readFileSync(new URL("../vendor/pob/src/GameVersions.lua", import.meta.url), "utf8"),
)?.[1];

export const TREE_VERSIONS: string[] = [...(list ?? "").matchAll(/"([^"]+)"/g)].map(
  (match) => match[1] ?? "",
);

/** Newest tree, `latestTreeVersion` in PoB's own terms. */
export const LATEST_TREE = TREE_VERSIONS.at(-1) ?? "";

/** The one before it, so a test can convert from something to something newer. */
export const PREVIOUS_TREE = TREE_VERSIONS.at(-2) ?? "";
