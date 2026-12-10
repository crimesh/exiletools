#!/usr/bin/env bash
# Stages the runtime into src-tauri/resources/pob-engine, which `tauri build` ships. LuaJIT is
# compiled in, so only Lua travels: vendor is 435 MB, the staged copy 53 MB.
set -euo pipefail
cd "$(dirname "$0")/.."

POB=vendor/pob
OUT=src-tauri/resources/pob-engine

[ -d "$POB/src" ] || { echo "vendor/pob missing, run 'pnpm pob'" >&2; exit 1; }

# Staging is a fresh copy, so the stamp only says "nothing that feeds it changed since".
STAMP="$OUT/.stamp"
if [ -f "$STAMP" ] &&
  [ -z "$(find "$POB/src" "$POB/runtime" src/core/pob/lua -type f -newer "$STAMP" -print -quit)" ]; then
  echo "engine: already staged"
  exit 0
fi

rm -rf "$OUT"
mkdir -p "$OUT/lua" "$OUT/pob"
cp src/core/pob/lua/*.lua "$OUT/lua/"
# MIT asks for the notice to travel with the source.
cp "$POB/LICENSE.md" "$OUT/pob/LICENSE.md"

# TreeData JSON and Lua stay, older versions included: a build from last league carries
# treeVersion="0_4" and PoB throws on a tree it cannot find. The art does not: `SimpleGraphic`
# drops `runtime/SimpleGraphic/`, where every `.tga` and `.tgf` lives, so only the two legion jpgs
# are named.
#
# A tar pipe, not rsync: the Windows runner has no rsync. `--exclude` matches archive member
# names, which is why `tar -C` replaces a subshell.
tar -C "$POB" -cf - \
  --exclude './src/TreeData/*/*.zst' --exclude './src/TreeData/*/*.png' \
  --exclude './src/TreeData/*/*.jpg' --exclude 'SimpleGraphic' \
  --exclude '*.dll' --exclude '*.exe' \
  src runtime | tar -xf - -C "$OUT/pob"

touch "$STAMP"
