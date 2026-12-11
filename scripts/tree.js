#!/usr/bin/env node
// Copies PoB's tree art into public/tree: the WebP atlases go as they are, the PNG plates and
// connectors are cut out and re-encoded, and `atlas.json` carries the rects for both.
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Transformer } from "@napi-rs/image";

const root = fileURLToPath(new URL("..", import.meta.url));
const POB = join(root, "vendor/pob");
const OUT = join(root, "public/tree");

const SHEETS = ["skills.webp", "frame.webp", "mastery-effect-active.webp"];
const ART_QUALITY = 92; // Full-screen art, where banding would show.
const LINE_QUALITY = 88; // Thin strips, where 88 is invisible.

/** `spriteCoords` from tree.lua: a plain literal, so no Lua needed. */
function readSpriteCoords(path) {
  const text = readFileSync(path, "utf8");
  const start = text.indexOf("\tspriteCoords={");
  const body = text.slice(start, text.indexOf("\n\ttree=", start));
  const sprites = {};
  for (const [, file, block] of body.matchAll(/\["([^"]+)"\]=\{(.*?)\n\t\t\}/gs)) {
    // File keys are always quoted, sprite names only when they are asset paths.
    const entries = {};
    for (const [, quoted, bare, rect] of block.matchAll(
      /(?:\["([^"]+)"\]|([\w' "]+))=\{(.*?)\}/gs,
    )) {
      entries[quoted ?? bare] = Object.fromEntries(
        [...rect.matchAll(/(\w+)=(\d+)/g)].map(([, key, value]) => [key, Number(value)]),
      );
    }
    sprites[file] = entries;
  }
  return sprites;
}

/** PoB's tables are unordered, so sorting keeps the atlas stable between runs. */
const sorted = (value) =>
  typeof value !== "object" || value === null
    ? value
    : Array.isArray(value)
      ? value.map(sorted)
      : Object.fromEntries(
          Object.keys(value)
            .sort()
            .map((key) => [key, sorted(value[key])]),
        );

const crop = (file, { x, y, w, h }, quality) =>
  new Transformer(readFileSync(file)).crop(x, y, w, h).webpSync(quality);

function copySprites(src, dst) {
  const coords = readSpriteCoords(join(src, "tree.lua"));
  const sheets = {};
  const art = {};
  mkdirSync(join(dst, "art"), { recursive: true });
  for (const [file, entries] of Object.entries(coords)) {
    if (!existsSync(join(src, file))) {
      console.error(`skip ${file}: not shipped`);
      continue;
    }
    if (SHEETS.includes(file)) {
      const key = file.replace(/\.webp$/, "");
      copyFileSync(join(src, file), join(dst, file));
      // Rects differ in size within a sheet, so they travel with it.
      sheets[key] = {
        file,
        rects: Object.fromEntries(
          Object.entries(entries).map(([name, r]) => [name, [r.x, r.y, r.w, r.h]]),
        ),
      };
      console.log(`${key}: ${Object.keys(entries).length} sprites`);
      continue;
    }
    // Plates and the tree centre are drawn whole, one file each.
    for (const [name, rect] of Object.entries(entries)) {
      const path = `art/${name.replaceAll(":", "_")}.webp`;
      writeFileSync(join(dst, path), crop(join(src, file), rect, ART_QUALITY));
      art[name] = { file: path };
    }
    console.log(`${file}: ${Object.keys(entries).length} plates`);
  }
  return { sheets, art };
}

function copyConnectors(src, dst) {
  const connectors = {};
  mkdirSync(join(dst, "connectors"), { recursive: true });
  for (const name of readdirSync(src)
    .filter((f) => /^Character.*\.png$/.test(f))
    .sort()) {
    const image = new Transformer(readFileSync(join(src, name)));
    const { width, height } = image.metadataSync();
    const path = `connectors/${name.replace(/\.png$/, "")}.webp`;
    writeFileSync(join(dst, path), image.webpSync(LINE_QUALITY));
    connectors[name.replace(/\.png$/, "")] = { file: path, width, height };
  }
  console.log(`connectors: ${Object.keys(connectors).length}`);
  return connectors;
}

/** Newest tree the vendored PoB ships, so a vendor bump needs no edit. */
function treeDir() {
  // Relative to the repo, so the cwd does not matter.
  if (process.env.POB_TREE) return join(root, process.env.POB_TREE);
  const versions = readFileSync(join(POB, "src/GameVersions.lua"), "utf8");
  const list = /treeVersionList = \{([^}]*)\}/.exec(versions)?.[1] ?? "";
  const newest = [...list.matchAll(/"([^"]+)"/g)].at(-1)?.[1] ?? "";
  return join(POB, "src/TreeData", newest);
}

function main() {
  const [first, second] = process.argv.slice(2);
  const src = first || treeDir();
  const dst = second || OUT;
  if (!existsSync(src)) {
    console.error(`missing ${src}, run 'pnpm pob'`);
    return 1;
  }
  if (existsSync(join(dst, "atlas.json"))) {
    console.log("tree: already copied");
    return 0;
  }
  mkdirSync(dst, { recursive: true });
  const { sheets, art } = copySprites(src, dst);
  const atlas = { sheets, art, connectors: copyConnectors(src, dst) };
  writeFileSync(join(dst, "atlas.json"), JSON.stringify(sorted(atlas)));
  console.log(
    `atlas.json: ${Object.keys(sheets).length} sheets, ${Object.keys(art).length} art files`,
  );
  return Object.keys(sheets).length + Object.keys(art).length > 0 ? 0 : 1;
}

process.exit(main());
