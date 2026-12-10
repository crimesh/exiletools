#!/usr/bin/env node
// Stages PoB's engine for Tauri into src-tauri/resources/pob-engine.
// Reduction: ~450MiB -> ~50 MB
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const POB = join(root, "vendor/pob");
const LUA = join(root, "src/core/pob/lua");
const OUT = join(root, "src-tauri/resources/pob-engine");
const STAMP = join(OUT, ".stamp");

if (!existsSync(join(POB, "src")) || !existsSync(join(POB, "runtime"))) {
  console.error("vendor/pob incomplete, run 'pnpm pob'");
  process.exit(1);
}

// The engine only needs TreeData JSON and Lua.
const drop = (path) => {
  const p = path.split(sep).join("/");
  return (
    p.startsWith("runtime/SimpleGraphic/") ||
    /\.(dll|exe)$/i.test(p) ||
    /^src\/TreeData\/[^/]+\/[^/]+\.(zst|png|jpg)$/i.test(p) ||
    /^src\/Data\/Skills\/[^/]+\.zst$/i.test(p) ||
    /^src\/Assets\/[^/]+\.(png|zst)$/i.test(p)
  );
};

const stampTime = existsSync(STAMP) ? statSync(STAMP).mtimeMs : 0;

// Staging is a fresh copy, so the stamp only says "nothing that feeds it changed since".
const changed = (dir) =>
  readdirSync(dir, { withFileTypes: true }).some((entry) => {
    const path = join(dir, entry.name);
    return entry.isDirectory() ? changed(path) : statSync(path).mtimeMs > stampTime;
  });

if (stampTime && ![join(POB, "src"), join(POB, "runtime"), LUA].some(changed)) {
  console.log("engine: already staged");
  process.exit(0);
}

rmSync(OUT, { recursive: true, force: true });
mkdirSync(join(OUT, "lua"), { recursive: true });
mkdirSync(join(OUT, "pob"), { recursive: true });

for (const name of readdirSync(LUA)) {
  if (name.endsWith(".lua")) copyFileSync(join(LUA, name), join(OUT, "lua", name));
}
// MIT asks for the notice to travel with the source.
copyFileSync(join(POB, "LICENSE.md"), join(OUT, "pob", "LICENSE.md"));

// File by file, so filtered directories are not staged as empty.
const stage = (dir) => {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const from = join(dir, entry.name);
    if (drop(relative(POB, from))) continue;
    if (entry.isDirectory()) {
      stage(from);
      continue;
    }
    const to = join(OUT, "pob", relative(POB, from));
    mkdirSync(dirname(to), { recursive: true });
    copyFileSync(from, to);
  }
};
stage(join(POB, "src"));
stage(join(POB, "runtime"));

// A moved vendor directory would stage an empty tree and still exit clean.
if (!existsSync(join(OUT, "pob/src/GameVersions.lua"))) {
  console.error("staged into the wrong place, check the vendor/pob layout");
  process.exit(1);
}

writeFileSync(STAMP, "");
