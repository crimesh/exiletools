#!/usr/bin/env bash
# Vendors the PoB PoE2 fork at a pinned commit into vendor/pob, unmodified.
# A tarball, not a submodule: a submodule clones 310 MB of history on every checkout.
set -euo pipefail
cd "$(dirname "$0")/.."

# PoB-PoE2 0.25.0. Bump together with the tree data version.
repo="PathOfBuildingCommunity/PathOfBuilding-PoE2"
commit="${POB_COMMIT:-9a094f80853e72e5ca4a71530363dd5ea478dcb0}"
dest=vendor/pob

if [ -f "$dest/.pob-version" ] && [ "$(cut -d' ' -f1 "$dest/.pob-version")" = "$commit" ]; then
  echo "pob: $commit already vendored"
  exit 0
fi

tar_ball="$(mktemp -t pob.XXXXXX)"
trap 'rm -f "$tar_ball"' EXIT
echo "pob: fetching $repo@$commit"
curl -fsSL --retry 3 -o "$tar_ball" "https://codeload.github.com/$repo/tar.gz/$commit"

rm -rf "$dest"
mkdir -p "$dest"
tar -xzf "$tar_ball" -C "$dest" --strip-components=1

size="$(du -sh "$dest" | cut -f1)"
printf '%s %s %s\n' "$commit" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$size" >"$dest/.pob-version"
echo "pob: vendored $commit ($size)"
