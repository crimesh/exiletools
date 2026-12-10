#!/usr/bin/env bash
# Cross-builds the Windows installer on a macOS or Linux.
#
#   brew install mingw-w64 nsis # or: apt install gcc-mingw-w64-x86-64 nsis
#   rustup target add x86_64-pc-windows-gnu
#   pnpm install && pnpm pob
#   bash scripts/windows.sh [--debug] [--no-bundle]
set -euo pipefail
cd "$(dirname "$0")/.."

target=x86_64-pc-windows-gnu
profile=release
bundle=true
for arg in "$@"; do
  case "$arg" in
    --debug) profile=debug ;;
    --no-bundle) bundle=false ;;
    *) echo "unknown option: $arg" >&2; exit 1 ;;
  esac
done

command -v x86_64-w64-mingw32-gcc >/dev/null ||
  { echo "needs mingw-w64: brew install mingw-w64 (or: apt install gcc-mingw-w64-x86-64)" >&2; exit 1; }
$bundle && ! command -v makensis >/dev/null &&
  { echo "needs nsis: brew install nsis (or: apt install nsis)" >&2; exit 1; }
rustup target list --installed | grep -qx "$target" ||
  { echo "needs the target: rustup target add $target" >&2; exit 1; }
[ -d vendor/pob/src ] || { echo "missing vendor/pob, run 'pnpm pob'" >&2; exit 1; }

# NSIS over MSI.
args=(--target "$target")
$bundle && args+=(--config '{"bundle":{"targets":["nsis"]}}') || args+=(--no-bundle)
[ "$profile" = debug ] && args+=(--debug)

echo "building $target ($profile)" >&2
CC_x86_64_pc_windows_gnu=x86_64-w64-mingw32-gcc \
CXX_x86_64_pc_windows_gnu=x86_64-w64-mingw32-g++ \
AR_x86_64_pc_windows_gnu=x86_64-w64-mingw32-ar \
pnpm build "${args[@]}"
