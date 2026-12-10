#!/usr/bin/env node
// Re-downloads the parity corpus from ids.txt. Nothing downloaded here is committed: the builds
// are other people's, and a fresh clone just gets an empty corpus (the suite skips it).
//
//   node scripts/parity.js
//
// A line is either a pobb.in id ("A5szaDeXYGFN") or a poe.ninja POB link/id, which is where
// poe.ninja's build pages hand out builds. Both fetch raw XML.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { inflateSync } from "node:zlib";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const dir = join(root, "src/core/pob/test/parity");
const out = join(dir, "builds");

/** A bare id is a pobb.in one. A poe.ninja POB link or id says so. */
function url(id) {
  const link = /poe2?\.ninja\/.*?pob\/([^/?#\s]+)/.exec(id)?.[1];
  return link !== undefined
    ? `https://poe.ninja/poe2/pob/raw/${link}`
    : `https://pobb.in/${id}/xml`;
}

const ids = readFileSync(join(dir, "ids.txt"), "utf8")
  .split("\n")
  .map((line) => line.trim())
  .filter((line) => line !== "" && !line.startsWith("#"));

mkdirSync(out, { recursive: true });
for (const id of ids) {
  const from = url(id);
  console.log(`fetching ${from}`);
  const response = await fetch(from);
  if (!response.ok) {
    console.error(`${from} answered ${response.status}`);
    process.exitCode = 1;
    continue;
  }
  // Sites differ: pobb.in serves XML, poe.ninja a PoB code. The suite reads XML, so a code is
  // decoded here (base64url, then deflate) rather than making every reader of the corpus do it.
  const body = await response.text();
  const xml = body.trimStart().startsWith("<")
    ? body
    : inflateSync(Buffer.from(body.trim(), "base64url")).toString();
  const name = id.match(/[^/?#\s]+$/)[0];
  writeFileSync(join(out, `${name}.xml`), xml);
}
