#!/usr/bin/env node
// Builds the browser engine: patches PoB's Lua for 5.2, then links it with the vendored 5.2.4
// sources into src/web/pob/lua52.{js,wasm,data}. Needs emcc on PATH.
import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { PATCHES } from "./wasm/patches.js";

const root = fileURLToPath(new URL("..", import.meta.url));
const POB = join(root, "vendor/pob");
const LUA = join(root, "vendor/lua");
const OUT = join(root, "src/web/pob");
const TREE = join(OUT, "tree");
const LUA_FILES = join(OUT, "lua");
const STAMP = join(OUT, ".stamp");

if (!existsSync(join(POB, "src"))) {
  console.error("vendor/pob incomplete, run 'pnpm pob'");
  process.exit(1);
}
if (!existsSync(join(LUA, "src/lapi.c"))) {
  console.error("vendor/lua incomplete, run 'pnpm lua'");
  process.exit(1);
}

// The browser never opens a build file, a sprite sheet or an old tree, so none of it ships.
const drop = (path) => {
  const p = path.split(sep).join("/");
  if (p.startsWith("runtime/SimpleGraphic/") || p.startsWith("src/Export/")) return true;
  if (/\.(dll|exe|zst|webp|png|jpg)$/i.test(p)) return true;
  // Older trees stay behind, but `1_0` is walked so `tree.lua` in it survives.
  return p.startsWith("src/TreeData/") && !p.startsWith("src/TreeData/1_0");
};

const newest = (dir) =>
  readdirSync(dir, { withFileTypes: true }).reduce((latest, entry) => {
    const path = join(dir, entry.name);
    return Math.max(latest, entry.isDirectory() ? newest(path) : statSync(path).mtimeMs);
  }, 0);

const inputs = [join(POB, "src"), join(POB, "runtime"), LUA, join(root, "scripts/wasm")];
const built = existsSync(STAMP) ? statSync(STAMP).mtimeMs : 0;
if (built && inputs.every((dir) => newest(dir) < built)) {
  console.log("wasm: already built");
  process.exit(0);
}

rmSync(OUT, { recursive: true, force: true });
mkdirSync(TREE, { recursive: true });
mkdirSync(LUA_FILES, { recursive: true });

// PoB's own sources, filtered file by file so a dropped directory is not staged empty.
const stage = (dir) => {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const from = join(dir, entry.name);
    if (drop(relative(POB, from))) continue;
    if (entry.isDirectory()) {
      stage(from);
      continue;
    }
    const to = join(TREE, relative(POB, from));
    mkdirSync(dirname(to), { recursive: true });
    copyFileSync(from, to);
  }
};
stage(join(POB, "src"));
stage(join(POB, "runtime"));
copyFileSync(join(POB, "LICENSE.md"), join(TREE, "LICENSE.md"));
// `Launch.lua` reads the version out of it, which is what the planner header shows.
copyFileSync(join(POB, "manifest.xml"), join(TREE, "manifest.xml"));

// `engine.lua` requires `lua-utf8` and `shim` as plain modules, so they sit beside it.
for (const name of readdirSync(join(root, "src/core/pob/lua"))) {
  if (name.endsWith(".lua"))
    copyFileSync(join(root, "src/core/pob/lua", name), join(LUA_FILES, name));
}
copyFileSync(join(root, "scripts/wasm/prelude.lua"), join(LUA_FILES, "prelude.lua"));

// Each site must match exactly once: a vendor bump that moves one fails here, by file and reason.
for (const { file, reason, find, replace } of PATCHES) {
  const path = join(TREE, "src", file);
  const source = readFileSync(path, "utf8");
  const hits = source.split(find).length - 1;
  if (hits !== 1) {
    console.error(`wasm: ${file} matched ${hits} times for ${reason}, expected 1`);
    process.exit(1);
  }
  writeFileSync(path, source.replace(find, replace));
}

// A moved tree would stage nothing and still link.
if (!existsSync(join(TREE, "src/GameVersions.lua"))) {
  console.error("staged into the wrong place, check the vendor/pob layout");
  process.exit(1);
}

const sources = readdirSync(join(LUA, "src"))
  .filter((name) => name.endsWith(".c"))
  .map((name) => join(LUA, "src", name));

execFileSync(
  "emcc",
  [
    ...sources,
    join(root, "scripts/wasm/host.c"),
    "-O2",
    "-std=gnu99",
    `-I${LUA}/src`,
    `-I${TREE}/src`,
    `-I${TREE}/runtime`,
    "-sALLOW_MEMORY_GROWTH=1",
    "-sINITIAL_MEMORY=536870912",
    // The default 64 KB C stack overflows inside PoB's parser on a real build.
    "-sSTACK_SIZE=8388608",
    "-sEXPORTED_FUNCTIONS=['_host_boot','_host_call','_host_stack','_host_heap_mb','_malloc','_free']",
    "-sEXPORTED_RUNTIME_METHODS=['ccall','cwrap','UTF8ToString']",
    // Without this Emscripten runs main(), the REPL blocks on stdin and the page hangs silently.
    "-sINVOKE_RUN=0",
    "-sEXPORT_ES6=1",
    "-sLZ4=1",
    // Web and worker only: without this Emscripten also emits a Node branch that imports
    // `node:module`, which Vite externalizes with a warning on every build.
    "-sENVIRONMENT=web,worker",
    `--preload-file=${TREE}@/app/pob`,
    `--preload-file=${LUA_FILES}@/app/lua`,
    "-o",
    join(OUT, "lua52.js"),
  ],
  { stdio: "inherit" },
);

writeFileSync(STAMP, "");
const size = (name) => Math.round(statSync(join(OUT, name)).size / 1024);
console.log(`wasm: lua52.wasm ${size("lua52.wasm")} KB, lua52.data ${size("lua52.data")} KB`);
