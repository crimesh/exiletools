#!/usr/bin/env node
// Trade search misses ids for the lineage gems, so look each one up by name. Run by hand;
// GGG rate-limits, so it walks the list slowly and resumes from the saved map.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = join(root, "src/core/data/lineage.json");
const ITEMS = "https://repoe-fork.github.io/poe2/base_items.json";
const HOURS = "https://exiletools.crimesh.xyz/economy/hours";
const SEARCH = "https://www.pathofexile.com/api/trade2/search/poe2/Conquerors%20of%20Wraeclast";
const FETCH = "https://www.pathofexile.com/api/trade2/fetch";
const AGENT = "OAuth exiletools/1.0.1 (contact: github.com/crimesh/exiletools)";
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const icons = existsSync(OUT) ? JSON.parse(readFileSync(OUT, "utf8")) : {};
const get = async (url) => {
  const res = await fetch(url, { headers: { "user-agent": AGENT } });
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return res.json();
};

// Both the singular Gem and plural SupportGem folders hold lineage gems; base_items holds names.
const items = await get(ITEMS);
const paths = new Set();
const walk = (value) => {
  if (Array.isArray(value)) value.forEach(walk);
  else if (value && typeof value === "object") {
    for (const [key, child] of Object.entries(value)) {
      if (key.startsWith("Metadata/Items/Gem/") || key.startsWith("Metadata/Items/Gems/SupportGem"))
        paths.add(key);
      walk(child);
    }
  }
};
for (const epoch of (await get(HOURS)).slice(0, 3))
  walk(await get(`https://exiletools.crimesh.xyz/economy/${epoch}`));
const names = [...new Set([...paths].map((path) => items[path]?.name))].filter(
  (name) => name && !name.startsWith("[") && !name.startsWith("Uncut "),
);
const todo = names.filter((name) => !(name in icons));
console.log(`lineage: ${todo.length} to look up, ${Object.keys(icons).length} already saved`);

for (const name of todo) {
  let done = false;
  let misses = 0;
  for (let attempt = 0; attempt < 40 && !done; attempt++) {
    await sleep(attempt === 0 ? 6000 : 60_000);
    if (attempt > 0 && attempt % 5 === 0) console.log(`${name} still waiting (${attempt}m)`);
    const res = await fetch(SEARCH, {
      method: "POST",
      headers: { "user-agent": AGENT, "content-type": "application/json" },
      body: JSON.stringify({
        query: { status: { option: "online" }, type: name },
        sort: { price: "asc" },
      }),
    });
    if (res.status === 429) {
      if (++misses >= 20) {
        console.log(`lineage: still rate limited after ${misses} minutes, rerun later`);
        process.exit(0);
      }
      continue;
    }
    misses = 0;
    if (!res.ok) {
      console.log(name, "search", res.status);
      break;
    }
    const search = await res.json();
    if (!search.result?.length) {
      console.log(name, "no results");
      break;
    }
    await sleep(1200);
    const fetchRes = await fetch(`${FETCH}/${search.result[0]}`, {
      headers: { "user-agent": AGENT },
    });
    if (!fetchRes.ok) continue;
    const fetched = await fetchRes.json();
    const icon = fetched.result?.[0]?.item?.icon;
    if (icon) {
      icons[name] = icon.slice(icon.indexOf("/gen/image"));
      console.log(name, "ok");
    } else console.log(name, "no icon");
    writeFileSync(OUT, `${JSON.stringify(icons, null, 2)}\n`);
    done = true;
  }
  if (!done) console.log(name, "gave up this run");
}
console.log(`lineage: ${Object.keys(icons).length} icons -> ${OUT.slice(root.length + 1)}`);
