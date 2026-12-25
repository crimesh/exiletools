#!/usr/bin/env bash
# Prepares the Lua the browser engine runs: PUC-Rio 5.2.4 from lua.org, plus the three patches in
# scripts/lua/ that PoB's sources need and stock 5.2.4 does not do. No fork is vendored, so a
# bump is a new tarball checksum and a patch that fails loudly instead of a silent source drift.
set -euo pipefail
cd "$(dirname "$0")/.."

version=5.2.4
# The official release checksum, so a mangled or replaced tarball fails here, not in the build.
sum=b9e2e4aad6789b3b63a056d442f7b39f0ecfca3ae0f1fc0ae4e9614401b69f4b
dest=vendor/lua
patches=scripts/lua

if [ -f "$dest/.lua-version" ] && [ "$(cut -d' ' -f1 "$dest/.lua-version")" = "$version" ]; then
  echo "lua: $version already staged"
  exit 0
fi

tar_ball="$(mktemp -t lua.XXXXXX)"
trap 'rm -f "$tar_ball"' EXIT
echo "lua: fetching $version"
curl -fsSL --retry 3 -o "$tar_ball" "https://www.lua.org/ftp/lua-$version.tar.gz"

echo "$sum  $tar_ball" | shasum -a 256 -c - >/dev/null || {
  echo "lua: checksum mismatch, expected $sum"
  exit 1
}

rm -rf "$dest"
mkdir -p "$dest"
tar -xzf "$tar_ball" -C "$dest" --strip-components=1
# The standalone interpreter is not part of a library build, and both it and `luac` define `main`.
rm -f "$dest/src/lua.c" "$dest/src/luac.c" "$dest/src/lua.hpp"
rm -rf "$dest/doc" "$dest/man" "$dest/README"

for patch in "$patches"/*.patch; do
  # `patch` fails on a hunk that does not apply, which is what makes a 5.2.5 safe: it cannot
  # silently apply half of one.
  patch -p1 -s -d "$dest" <"$patch" || {
    echo "lua: $(basename "$patch") does not apply to $version"
    exit 1
  }
done

printf '%s %s\n' "$version" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" >"$dest/.lua-version"
echo "lua: staged $version + $(ls "$patches"/*.patch | wc -l | tr -d ' ') patches"
