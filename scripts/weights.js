// Real affix spawn weights, which PoB does not carry. Its `weightVal` is 0 or 1 (which base a tier
// rolls on, never how often). poe2db publishes `DropChance` per tier per slot but no longer the mod
// id, so the two join on affix, level, generation type, spawn tags and stat text.
//
// Writes src/core/data/weights.json as { weights, baseSlot }. A base missing from `baseSlot` keeps
// PoB's weight of 1, and the app says so rather than pretending.

import { readFile, writeFile } from "node:fs/promises";

// shortcut: a slot poe2db has no modifier page for keeps the previous file's weights, because one
// missing page must not block the other 49. Re-run when the Tower/Targe/Crest shield pages appear.
const SLOTS = [
  "Amulets",
  "Belts",
  "Rings",
  "Talismans",
  "Quivers",
  "Foci",
  "Traps",
  "Bows",
  "Crossbows",
  "Claws",
  "Daggers",
  "Flails",
  "One_Hand_Axes",
  "One_Hand_Maces",
  "One_Hand_Swords",
  "Quarterstaves",
  "Sceptres",
  "Spears",
  "Staves",
  "Wands",
  "Two_Hand_Axes",
  "Two_Hand_Maces",
  "Two_Hand_Swords",
  "Bucklers",
  "Tower_Shields",
  "Targes",
  "Crest_Shields",
  "Gloves_str",
  "Gloves_dex",
  "Gloves_int",
  "Gloves_str_dex",
  "Gloves_dex_int",
  "Gloves_str_int",
  "Helmets_str",
  "Helmets_dex",
  "Helmets_int",
  "Helmets_str_dex",
  "Helmets_dex_int",
  "Helmets_str_int",
  "Boots_str",
  "Boots_dex",
  "Boots_int",
  "Boots_str_dex",
  "Boots_dex_int",
  "Boots_str_int",
  "Body_Armours_str",
  "Body_Armours_dex",
  "Body_Armours_int",
  "Body_Armours_str_dex",
  "Body_Armours_dex_int",
  "Body_Armours_str_int",
  "Body_Armours_str_dex_int",
];

const POB_DIR = new URL("../vendor/pob/src/Data/", import.meta.url);
const MOD_FILES = ["ModItem.lua", "ModItemExclusive.lua", "ModCorrupted.lua", "ModVeiled.lua"];

const plain = (html) =>
  html
    .replace(/<[^>]*>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/[—–]/g, "-")
    .replace(/\s+/g, " ")
    .trim();

/** What a poe2db row shares with PoB's tables. The stat text tells same-level twins apart. */
const joinKey = (type, affix, level, spawn, text) => `${type}|${affix}|${level}|${spawn}|${text}`;

const tags = (list) =>
  [...new Set([...list.matchAll(/"([^"]+)"/g)].map((m) => m[1]))]
    .sort((a, b) => a.localeCompare(b))
    .join(",");

/** PoB's own mod ids, keyed by everything of a mod that poe2db still publishes. */
async function pobIds() {
  const byKey = new Map();
  for (const file of MOD_FILES) {
    const lua = await readFile(new URL(file, POB_DIR), "utf8");
    for (const line of lua.split("\n")) {
      const mod = /^\t\["([^"]+)"\] = \{ (.*?) \},?$/.exec(line);
      if (!mod) continue;
      const [, id, body] = mod;
      const type = /type = "(\w+)"/.exec(body)?.[1];
      const affix = /affix = "(?:[^"\\]|\\.)*"/.exec(body)?.[0].slice(9, -1);
      const level = /level = (\d+)/.exec(body)?.[1];
      const spawn = /weightKey = \{ ([^}]*) \}/.exec(body)?.[1];
      if (!type || !level || spawn === undefined) continue;
      const stats = /affix = "(?:[^"\\]|\\.)*", (.*?), statOrder = /.exec(body)?.[1] ?? "";
      const text = plain([...stats.matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((m) => m[1]).join(""));
      byKey.set(joinKey(type, affix, level, tags(spawn), text), id);
    }
  }
  return byKey;
}

/** Rows embed unescaped HTML quotes, so no row is valid JSON: pattern out the fields. */
function rows(html, ids) {
  const out = [];
  let unmatched = 0;
  const row =
    /\{"Name":"([^"]*)","Level":"(\d+)","ModGenerationTypeID":"(\d+)",.*?"DropChance":"?(\d+)"?,"str":"(.*?)","fossil_no":\[[^\]]*\],"adds_no":\[[^\]]*\],"spawn_no":(\[[^\]]*\])/g;
  for (const [, name, level, gen, rawWeight, rawText, spawn] of html.matchAll(row)) {
    // Rows named "TBD" carry no text, so they cannot join and keep PoB's flat weight.
    const id = ids.get(
      joinKey({ 1: "Prefix", 2: "Suffix" }[gen] ?? gen, name, level, tags(spawn), plain(rawText)),
    );
    const weight = Number(rawWeight);
    if (id === undefined) {
      unmatched += 1;
      continue;
    }
    if (weight > 0) out.push({ id, weight });
  }
  return { rows: out, unmatched };
}

const baseNames = (html) => [
  ...new Set(
    [...html.matchAll(/class="whiteitem [A-Za-z ]+"[^>]*href="([^"]+)"/g)].map((m) =>
      m[1].replace(/_/g, " "),
    ),
  ),
];

const ids = await pobIds();
const baseSlot = {};
const weights = {};
const path = new URL("../src/core/data/weights.json", import.meta.url);
const previous = await readFile(path, "utf8").then(JSON.parse, () => ({}));
const skipped = [];

for (const slot of SLOTS) {
  const response = await fetch(`https://poe2db.tw/us/${slot}`, {
    headers: { "user-agent": "OAuth exiletools/1.0.1 (contact: github.com/crimesh/exiletools)" },
  });
  if (response.status === 404) {
    let kept = 0;
    for (const [id, bySlot] of Object.entries(previous.weights ?? {})) {
      if (bySlot[slot] === undefined) continue;
      (weights[id] ??= {})[slot] = bySlot[slot];
      kept += 1;
    }
    for (const [name, where] of Object.entries(previous.baseSlot ?? {})) {
      if (where === slot) baseSlot[name] = slot;
    }
    console.log(`${slot}: no modifier page yet, kept ${kept} weights`);
    skipped.push(slot);
    continue;
  }
  if (!response.ok) throw new Error(`${slot}: HTTP ${response.status}`);
  const html = await response.text();
  const { rows: weighted, unmatched } = rows(html, ids);
  // A page with no rows is an item index, not a modifier table: it names bases but cannot weigh them.
  if (weighted.length > 0) for (const name of baseNames(html)) baseSlot[name] ??= slot;
  for (const { id, weight } of weighted) (weights[id] ??= {})[slot] = weight;
  const note = unmatched ? `, ${unmatched} rows matched no PoB mod` : "";
  console.log(`${slot}: ${weighted.length} weighted tiers${note}`);
  await new Promise((resolve) => setTimeout(resolve, 300));
}

const out = { source: "poe2db DropChance, joined to PoB mod ids", baseSlot, weights };
await writeFile(path, `${JSON.stringify(out)}\n`);
console.log(
  `wrote ${path.pathname}: ${Object.keys(weights).length} mods, ${Object.keys(baseSlot).length} bases`,
);
if (skipped.length) console.log(`skipped, no poe2db page yet: ${skipped.join(", ")}`);
