#!/usr/bin/env bash
# Decodes PoB's zstd DDS tree art into WebP under public/tree/.
# Generated, not committed: a clean checkout draws the tree as plain shapes.
#
#   pnpm tree             # everything the canvas draws (~23 MB)
#   pnpm tree skills_128  # just one sheet
#
# Decoding takes minutes, so with no argument this skips when the atlas exists.
set -euo pipefail
cd "$(dirname "$0")/.."

# The newest tree the vendored PoB ships, so a vendor bump needs no edit here.
tree="${POB_TREE:-vendor/pob/src/TreeData/$(sed -n 's/^treeVersionList = {.*"\([^"]*\)" }$/\1/p' vendor/pob/src/GameVersions.lua)}"
out=public/tree
[ -d "$tree" ] || { echo "missing $tree, run 'pnpm pob'" >&2; exit 1; }
[ $# -eq 0 ] && [ -f "$out/atlas.json" ] && exit 0

# Node frames, group backgrounds, jewel sockets, mastery patterns, icons and class plates.
# Left out on purpose: legion, oils and skills-disabled, which no screen draws.
default=group-background,jewel-sockets,mastery-active-effect,skills_,background_1024,ascendancy-background

command -v uv >/dev/null || { echo "needs uv (https://docs.astral.sh/uv)" >&2; exit 1; }
mkdir -p "$out"
# `uv run`, not `./tree.py`: the shebang is a POSIX path and Windows has no exec bit.
uv run scripts/tree.py "$tree" "$out" "${1:-$default}"
