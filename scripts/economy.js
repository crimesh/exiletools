#!/usr/bin/env node
// Bakes the feed's metadata paths to names, icons and groups into src/web/data/economy.json: a
// browser cannot read either document that holds them. `--force` after a patch.
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = join(root, "src/web/data/economy.json");

const ITEMS = "https://repoe-fork.github.io/poe2/base_items.json";
const STATIC = "https://www.pathofexile.com/api/trade2/data/static";
const AGENT = "OAuth exiletools/1.0.1 (contact: github.com/crimesh/exiletools)";

const get = async (url) => {
  const res = await fetch(url, { headers: { "user-agent": AGENT } });
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return res.json();
};

// Nothing here has an input to compare against, so the file itself is the stamp: GGG's documents
// change on a patch, and a dev server start must not fetch them twice a day.
if (existsSync(OUT) && !process.argv.includes("--force")) {
  console.log("economy: already baked, --force after a patch");
  process.exit(0);
}

const [items, staticData] = await Promise.all([get(ITEMS), get(STATIC)]);

// Feed path to display name. `market.ts` falls back to the path's last segment.
const names = {};
for (const [path, item] of Object.entries(items)) {
  if (item?.name) names[path] = item.name;
}

// The trade site's own grouping, so a tab means the same thing here as there.
const groups = staticData.result.map((group) => ({
  id: group.id,
  entries: (group.entries ?? []).flatMap((entry) =>
    typeof entry.id === "string" && typeof entry.text === "string"
      ? [{ id: entry.id, text: entry.text, ...(entry.image ? { image: entry.image } : {}) }]
      : [],
  ),
}));

const relative = OUT.slice(root.length + 1);
mkdirSync(dirname(OUT), { recursive: true });
// Pretty, because `vp fmt` owns this file like any other and a minified one diffs on every run.
writeFileSync(OUT, `${JSON.stringify({ names, groups }, null, 2)}\n`);
console.log(`economy: ${Object.keys(names).length} names, ${groups.length} groups -> ${relative}`);
