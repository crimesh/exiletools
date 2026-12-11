import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";
import { execFileSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EngineSupervisor, type EngineStats } from "../index";

/**
 * Integration tests against the real vendored PoB engine: it boots, parses item text the way the
 * game writes it, and stats react to what we hand it. Skipped, not faked, without LuaJIT or the
 * vendored source, so a fresh clone still runs the unit tests.
 */

const BUILD = readFileSync(new URL("./fixtures/build.xml", import.meta.url), "utf8");

function hasLuajit(): boolean {
  try {
    execFileSync("luajit", ["-v"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

const RING = `Rarity: Rare
Doom Coil
Sapphire Ring
--------
Item Level: 68
--------
+80 to maximum Life
`;

// A plain life jewel, written the way the game copies one.
const JEWEL = `Rarity: MAGIC
Splintered Mind
Emerald
--------
Item Level: 80
--------
+40 to maximum Life
`;

const available = hasLuajit();
const engine = new EngineSupervisor();

describe.skipIf(!available)("EngineSupervisor (real PoB engine)", () => {
  beforeAll(async () => {
    await engine.start();
  }, 120_000);

  afterAll(async () => {
    await engine.stop();
  });

  it("boots and answers ping with the vendored version", async () => {
    const pong = await engine.ping();
    expect(pong.pong).toBe(true);
    expect(pong.version).toMatch(/^\d+\.\d+\.\d+/);
  });

  it("computes a base stat sheet for an empty build", async () => {
    const stats = await engine.stats();
    // Level 1 Ranger with nothing equipped: these are engine truths, not our numbers.
    expect(stats["Life"]).toBeGreaterThan(0);
    expect(stats["Mana"]).toBeGreaterThan(0);
    expect(stats["FireResist"]).toBe(-50);
  });

  it("equips copied item text and the stats move by the mods on it", async () => {
    const before = await engine.stats();
    const equipped = await engine.setItem(RING);

    expect(equipped.base).toBe("Sapphire Ring");
    expect(equipped.slot).toBe("Ring 1");
    expect(equipped.rarity).toBe("RARE");
    // Not exactly +80: PoB's inherent 5% increased Life (modDB:Sum("INC", nil, "Life"))
    // applies on top, so +80 lands as +84.
    const gained = (equipped.stats["Life"] as number) - (before["Life"] as number);
    expect(gained).toBeGreaterThanOrEqual(80);
    expect(gained).toBeLessThanOrEqual(80 * 1.1);
  });

  it("applies config mods to the same live build", async () => {
    const before = await engine.stats();
    const after = await engine.setConfig(["+100 to maximum Life"]);
    const gained = (after.stats["Life"] as number) - (before["Life"] as number);
    expect(gained).toBeGreaterThanOrEqual(100);
    expect(gained).toBeLessThanOrEqual(100 * 1.1);
  });

  it("round-trips the build through a shareable code", async () => {
    const before = await engine.stats();
    const code = await engine.buildCode();
    expect(code.length).toBeGreaterThan(100);
    // Importing our own code must reproduce the same numbers, not reset the build.
    const imported = await engine.importBuild(code);
    expect(imported.stats["Life"]).toBe(before["Life"]);
  }, 60_000);

  it("serves the passive tree and allocates a node", async () => {
    const tree = await engine.tree();
    expect(tree.nodes.length).toBeGreaterThan(4000);
    expect(tree.groups.length).toBeGreaterThan(1000);
    // Every class the game offers, not the two ipairs() happens to stop at.
    expect(tree.classes.map((c) => c.name)).toEqual(
      expect.arrayContaining([
        "Witch",
        "Ranger",
        "Warrior",
        "Sorceress",
        "Huntress",
        "Mercenary",
        "Monk",
        "Druid",
      ]),
    );
    // Every node must resolve to a real group, or the canvas draws in the wrong place.
    const groupIds = new Set(tree.groups.map((g) => g.id));
    const orphans = tree.nodes.filter((n) => n.group === null || !groupIds.has(n.group));
    expect(orphans).toHaveLength(0);

    // Links PoB refuses to draw must not be sent: a mastery hides its link to its granted node,
    // and an ascendancy link would run from its cluster to a class start across the whole tree
    // (PassiveTree.lua:283-322).
    const byId = new Map(tree.nodes.map((n) => [n.id, n]));
    const unDrawable = tree.links.filter(([from, to]) => {
      const a = byId.get(from);
      const b = byId.get(to);
      if (!a || !b) return true;
      return a.ascendancy !== b.ascendancy || a.type === "OnlyImage" || b.type === "OnlyImage";
    });
    expect(unDrawable).toHaveLength(0);
    expect(tree.links.length).toBeGreaterThan(2000);
    expect(tree.links.filter(([, , orbit]) => orbit !== 0).length).toBeGreaterThan(1000);
    for (const cls of tree.classes) {
      expect(cls.plate?.image).toBeTruthy();
      // PoB adds a "None" pseudo-ascendancy with no art, every real one is painted.
      for (const ascendancy of cls.ascendancies) {
        if (ascendancy.name === "None") expect(ascendancy.plate).toBeNull();
        else expect(ascendancy.plate?.image).toBeTruthy();
      }
    }

    const start = tree.nodes.find((n) => n.type === "Normal" && n.group !== null);
    expect(start).toBeDefined();
    const before = (await engine.stats())["Life"];
    // A real neighbour of an allocated node, so the path exists.
    const allocated = new Set(tree.allocated);
    const ascendancyNodes = tree.nodes.filter((n) => n.ascendancy && !allocated.has(n.id));
    expect(ascendancyNodes.length).toBeGreaterThan(0);
    const neighbour = tree.nodes.find((n) => !allocated.has(n.id) && n.group !== null);
    expect(neighbour).toBeDefined();
    const result = await engine.allocNode((neighbour as { id: number }).id);
    expect(result.ok).toBe(true);
    // A click allocates the path, so the reply lists every allocated id.
    expect(result.allocated.length).toBeGreaterThan(tree.allocated.length);
    // A plain "+10 Str" may not move Life, but the node is still reported.
    expect(typeof (await engine.stats())["Life"]).toBe("number");
    expect(before).toBeDefined();

    // No path to the allocated tree is a click the UI allowed, so answer no and leave the tree
    // alone. Common case: an ascendancy node before an ascendancy is picked.
    const refused = await engine.allocNode((ascendancyNodes[0] as { id: number }).id);
    expect(refused.ok).toBe(false);
    expect(refused.allocated).toEqual(result.allocated);
  }, 60_000);

  it("adds a socket group and moves dps", async () => {
    const before = (await engine.stats())["TotalDPS"];
    const after = await engine.addSkillGroup([
      "Fireball",
      "Controlled Destruction",
      "Elemental Focus",
    ]);
    expect(after.groups).toHaveLength(1);
    expect(after.main).toBe(1);
    const gems = after.groups[0]?.gems ?? [];
    expect(gems.map((g) => g.name)).toEqual([
      "Fireball",
      "Controlled Destruction",
      "Elemental Focus",
    ]);
    // PoB marks supports itself. If it did not, the DPS number would be meaningless.
    expect(gems[1]?.support).toBe(true);
    expect(after.stats["TotalDPS"]).toBeGreaterThan((before ?? 0) + 50);

    // A support cannot lead a link, and a typo is an error, not an empty group.
    await expect(engine.addSkillGroup(["Controlled Destruction"])).rejects.toThrow(/support gem/);
    await expect(engine.addSkillGroup(["Fireball", "Nope"])).rejects.toThrow(/unknown gem/);
    // Levels past the gem's own cap are rejected, not clamped: silent clamping hides the mistake.
    await expect(engine.setGemLevel(1, 1, 99)).rejects.toThrow(/exceeds Fireball max level/);

    const removed = await engine.removeSkillGroup(1);
    expect(removed.groups).toHaveLength(0);
  }, 60_000);

  it("explains a stat with PoB's own breakdown text", async () => {
    const lines = await engine.breakdown("Life");
    expect(lines.length).toBeGreaterThan(0);
    // Colour codes (^8 etc.) must not leak into UI text.
    expect(lines.some((line) => /\^\d/.test(line))).toBe(false);
    expect(lines.join(" ")).toMatch(/base/i);

    // A stat PoB knows but has no breakdown for is empty, not an error.
    expect(await engine.breakdown("Armour")).toEqual([]);
    // A typo is an error, so the UI can tell the two apart.
    await expect(engine.breakdown("NotAStat")).rejects.toThrow(/unknown stat/);
  }, 60_000);

  it("types item mods the way PoB does instead of guessing", async () => {
    // PoB parses each block into its own list, so the engine returns typing for free.
    const item = [
      "Item Class: Rings",
      "Rarity: Rare",
      "Doom Coil",
      "Sapphire Ring",
      "--------",
      "Requirements:",
      "Level: 45",
      "--------",
      "Item Level: 68",
      "--------",
      "+22% to Cold Resistance (implicit)",
      "--------",
      "Adds 4 to 9 Physical Damage to Attacks",
      "+18 to maximum Life",
      "+31% to Fire Resistance",
      "+12% to Chaos Resistance",
      "--------",
      "Corrupted",
      "",
    ].join("\n");
    const result = await engine.setItem(item);
    expect(result.mods.map((m) => m.type)).toEqual([
      "implicit",
      "explicit",
      "explicit",
      "explicit",
      "explicit",
    ]);
    expect(result.mods[0]?.text).toBe("+22% to Cold Resistance");
    expect(result.mods[1]?.text).toBe("Adds 4 to 9 Physical Damage to Attacks");
    expect(result.mods).toHaveLength(5);
    expect(result.stats.Life).toBeGreaterThan(0);
  }, 60_000);

  it("offers the gem catalogue the UI autocompletes from", async () => {
    const gems = await engine.gems();
    // Every gem, supports included: filtering on naturalMaxLevel would drop all the supports.
    expect(gems.length).toBe(970);
    expect(gems.filter((g) => g.support)).toHaveLength(568);
    const fireball = gems.find((g) => g.name === "Fireball");
    expect(fireball).toBeDefined();
    expect(fireball?.level).toBe(20);
    expect(fireball?.support).toBe(false);
    expect(fireball?.reqInt).toBe(100);
    expect(gems.find((g) => g.name === "Controlled Destruction")?.support).toBe(true);
    // Sorted, so the UI renders it as is.
    const names = gems.map((g) => g.name);
    expect(names.toSorted()).toEqual(names);
  }, 60_000);

  it("selects a class and gives the build its attributes", async () => {
    const witch = await engine.selectClass("Witch");
    expect(witch.stats["Int"]).toBeGreaterThan(witch.stats["Str"] as number);
    const ranger = await engine.selectClass("Ranger");
    expect(ranger.stats["Dex"]).toBeGreaterThan(ranger.stats["Int"] as number);
  }, 60_000);

  it("offers PoB's config options and applies one", async () => {
    const { sections } = await engine.config();
    // PoB's own section list: General, Skill Options, When In Combat, Enemy Stats, …
    expect(sections.map((section) => section.name)).toEqual(
      expect.arrayContaining(["General", "When In Combat", "Enemy Stats", "Custom Modifiers"]),
    );
    expect(sections.flatMap((section) => section.vars).length).toBeGreaterThan(300);
    // A list option carries the choices the UI needs to render a dropdown.
    const penalty = sections.flatMap((s) => s.vars).find((v) => v.var === "resistancePenalty");
    expect(penalty?.type).toBe("list");
    expect(penalty?.choices?.length).toBeGreaterThan(3);

    // Real behaviour, not cosmetics: the act penalty moves the resistances PoB reports.
    const before = await engine.stats();
    const after = await engine.setConfigVar("resistancePenalty", -20);
    expect(after.stats["FireResist"]).toBeGreaterThan(before["FireResist"] as number);
    expect(after.stats["ColdResist"]).toBeGreaterThan(before["ColdResist"] as number);
    // The value round-trips, so the tab shows what the engine kept.
    const saved = (await engine.config()).sections
      .flatMap((s) => s.vars)
      .find((v) => v.var === "resistancePenalty");
    expect(saved?.value).toBe(-20);
    await expect(engine.setConfigVar("notAnOption", 1)).rejects.toThrow(/unknown config option/);
  }, 60_000);

  it("chooses an ascendancy and clears it again", async () => {
    await engine.selectClass("Witch");
    const chosen = await engine.selectAscendancy("Infernalist");
    expect(chosen.ascendClassName).toBe("Infernalist");
    // The ascendancy start node is allocated by PoB, so the tree reports it.
    expect((await engine.tree()).ascendClassName).toBe("Infernalist");
    const cleared = await engine.selectAscendancy("");
    expect(cleared.ascendClassName).toBe("None");
    await expect(engine.selectAscendancy("NotAnAscendancy")).rejects.toThrow(/unknown ascendancy/);
  }, 60_000);

  it("imports a build written for an older tree", async () => {
    // A version mismatch makes Init() pop a GUI conversion and return early. The engine retargets
    // first, so an older build still loads: a stale targetVersion alone must not stop an import.
    const stale = `<?xml version="1.0"?><PathOfBuilding2>
      <Build level="92" targetVersion="0_4" className="Ranger"/><Tree activeSpec="1">
      <Spec treeVersion="0_4" classId="2" nodes="10101"/></Tree><Skills/><Items/><Config/></PathOfBuilding2>`;
    const imported = (await engine.importBuild(stale)) as unknown as {
      stats: EngineStats;
      level: number;
    };
    expect(imported.level).toBe(92);
    expect(imported.stats["Life"]).toBeGreaterThan(500);
    // ...and the engine is still usable for a save afterwards (savers survived).
    expect((await engine.buildCode()).length).toBeGreaterThan(100);
  }, 60_000);

  it("refuses a tree it does not ship instead of allocating the wrong nodes", async () => {
    // Node ids are renumbered between trees, so a newer build on an older tree allocates silently
    // wrong nodes. PoB's UI pops "Unknown Passive Tree Version", headless never sees it.
    const newer = `<?xml version="1.0"?><PathOfBuilding2>
      <Build level="92" targetVersion="9_9" className="Ranger"/><Tree activeSpec="1">
      <Spec treeVersion="9_9" classId="2" nodes="10101"/></Tree><Skills/><Items/><Config/></PathOfBuilding2>`;
    await expect(engine.importBuild(newer)).rejects.toThrow(/passive tree 9_9/);
    // The engine survives the refusal and still answers.
    expect((await engine.stats())["Life"]).toBeGreaterThan(0);
  }, 60_000);

  it("rejects an unknown slot instead of silently doing nothing", async () => {
    await expect(engine.setItem(RING, "Ring 7")).rejects.toThrow(/unknown slot/);
  });

  it("reports every gear slot and fills the right one", async () => {
    // A fresh build has the same slot list the game's gear panel does.
    const empty = await engine.items();
    const names = empty.slots.map((slot) => slot.slot);
    expect(names).toEqual(
      expect.arrayContaining([
        "Weapon 1",
        "Helmet",
        "Body Armour",
        "Ring 1",
        "Ring 2",
        "Belt",
        "Flask 1",
      ]),
    );
    // Jewel sockets belong to a base slot or a tree node. The grid is one row per slot.
    expect(names.some((name) => name.includes("Jewel Socket"))).toBe(false);

    // Without a slot the engine fills the first one that fits: a second ring must not replace
    // the first (that was the bug the old `slot` parameter hid).
    const first = await engine.setItem(RING);
    expect(first.slot).toBe("Ring 1");
    const second = await engine.setItem(RING.replace("Doom Coil", "Doom Coil II"));
    expect(second.slot).toBe("Ring 2");
    expect(second.slots.filter((slot) => slot.item !== null).map((slot) => slot.slot)).toEqual([
      "Ring 1",
      "Ring 2",
    ]);

    // An item that does not fit the picked slot is refused, not quietly equipped elsewhere.
    await expect(
      engine.setItem(RING.replace("Doom Coil", "Doom Coil III"), "Helmet"),
    ).rejects.toThrow(/does not fit Helmet/);
  }, 60_000);

  it("unequips a slot and the stats follow", async () => {
    await engine.setItem(RING);
    const before = await engine.stats();
    const after = await engine.clearItem("Ring 1");
    expect(after.slots.find((slot) => slot.slot === "Ring 1")?.item).toBeNull();
    expect(after.stats["Life"]).toBeLessThan(before["Life"] as number);
    // Clearing an empty slot is a no-op.
    expect(
      (await engine.clearItem("Ring 1")).slots.find((slot) => slot.slot === "Ring 1")?.item,
    ).toBeNull();
    await expect(engine.clearItem("Ring 7")).rejects.toThrow(/unknown slot/);
  }, 60_000);

  it("gives back item text that parses into the same slot with a changed roll", async () => {
    await engine.importBuild(BUILD);
    const before = await engine.items();
    const ring = before.slots.find((slot) => slot.slot === "Ring 1");
    expect(ring?.item?.raw).toContain("Rarity:");
    const life = before.stats.Life!;

    // Raise the ring's life roll, equip the edited text into the same slot.
    const edited = ring!.item!.raw!.replace(
      /\+(\d+) to maximum Life/,
      (_, value: string) => `+${Number(value) + 60} to maximum Life`,
    );
    expect(edited).not.toBe(ring!.item!.raw);
    const after = await engine.setItem(edited, "Ring 1");
    expect(after.slot).toBe("Ring 1");
    expect(after.stats.Life!).toBeGreaterThan(life);
  }, 120_000);

  it("edits a skill group: quality, enable and name", async () => {
    const added = await engine.addSkillGroup(["Fireball", "Controlled Destruction"]);
    const group = added.groups[added.groups.length - 1]!;
    expect(group.gems).toHaveLength(2);
    // Whether quality moves DPS depends on the gem, so assert the value, not damage.
    const withQuality = await engine.setGemQuality(group.index, 1, 20);
    expect(withQuality.groups.find((g) => g.index === group.index)?.gems[0]?.quality).toBe(20);
    expect(
      (await engine.skills()).groups.find((g) => g.index === group.index)?.gems[0]?.quality,
    ).toBe(20);

    // PoB always calculates the main group (CalcSetup: `index == mainSocketGroup or
    // (group.enabled and group.slotEnabled)`), so the flag is reported, not destructive.
    const disabled = await engine.setGroupEnabled(group.index, false);
    expect(disabled.groups.find((g) => g.index === group.index)?.enabled).toBe(false);
    expect(
      (await engine.setGroupEnabled(group.index, true)).groups.find((g) => g.index === group.index)
        ?.enabled,
    ).toBe(true);

    const renamed = await engine.renameSkillGroup(group.index, "mapping clear");
    expect(renamed.groups.find((g) => g.index === group.index)?.label).toBe("mapping clear");

    await expect(engine.setGemQuality(group.index, 1, 99)).rejects.toThrow(/out of range/);
    await expect(engine.renameSkillGroup(99, "x")).rejects.toThrow(/no skill group/);
  }, 120_000);

  it("fills the gear grid from a real imported build", async () => {
    // A real build from the parity set: 15 items in the normal slots, weapon set 2, so the swap
    // slots are the visible ones.
    const xml = readFileSync(new URL("./fixtures/build.xml", import.meta.url), "utf8");
    const imported = await engine.importBuild(xml);
    const filled = imported.slots.filter((slot) => slot.item !== null);
    expect(filled.length).toBeGreaterThan(10);
    expect(filled.map((slot) => slot.slot)).toEqual(
      expect.arrayContaining(["Helmet", "Body Armour", "Ring 1", "Ring 2"]),
    );
    const hidden = imported.slots.filter((slot) => !slot.shown).map((slot) => slot.slot);
    expect(hidden).toEqual(expect.arrayContaining(["Weapon 1", "Weapon 2"]));
    expect(hidden).not.toContain("Weapon 1 Swap");
    // item.name is PoB's "title, base", we report the bare name.
    expect(filled.find((slot) => slot.slot === "Ring 1")?.item?.name).not.toContain(",");
    // Mods come from PoB's parser, not from splitting the pasted text.
    expect(filled[0]?.item?.mods.length).toBeGreaterThan(0);
  }, 60_000);

  it("reports allocated tree sockets and puts a jewel in one", async () => {
    // Only allocated sockets are usable, and PoB keys them by node id ("Jewel 60735"), so the
    // grid lists them apart from gear.
    const xml = readFileSync(new URL("./fixtures/build.xml", import.meta.url), "utf8");
    const imported = await engine.importBuild(xml);
    expect(imported.jewels.length).toBeGreaterThan(0);
    // Every socket here is filled, so empty one and refill it: the UI's flow (clear, equip),
    // and it proves both directions.
    const target = imported.jewels[0]!;
    expect(target.slot).toBe(`Jewel ${target.nodeId}`);
    expect(target.label).not.toBe("Socket");
    const emptied = await engine.clearItem(target.slot);
    expect(emptied.jewels.find((jewel) => jewel.slot === target.slot)?.item).toBeNull();

    const life = emptied.stats.Life!;
    const result = await engine.setItem(JEWEL, target.slot);
    expect(result.slot).toBe(target.slot);
    expect(result.jewels.find((jewel) => jewel.slot === target.slot)?.item?.base).toBe("Emerald");
    expect(result.stats.Life!).toBeGreaterThan(life);

    // A socket whose node is not allocated is refused, not filled somewhere else.
    await expect(engine.setItem(JEWEL, "Jewel 1")).rejects.toThrow(/unknown slot/);
  }, 120_000);

  it("reports a parse failure for text that is not an item", async () => {
    await expect(engine.setItem("hello there")).rejects.toThrow();
  });

  it("restores an equipped item from its raw text", async () => {
    // The price check equips a candidate, reads the numbers, then puts the real item back. That
    // works only if `raw` from `items` goes straight back through `setItem`.
    await engine.clearItem("Ring 1");
    const settled = await engine.setItem(RING);
    const raw = settled.slots.find((slot) => slot.slot === "Ring 1")?.item?.raw;
    expect(raw).toContain("Sapphire Ring");

    await engine.clearItem("Ring 1");
    expect((await engine.stats())["Life"]).toBeLessThan(settled.stats["Life"] as number);

    const back = await engine.setItem(raw as string, "Ring 1");
    expect(back.stats["Life"]).toBe(settled.stats["Life"]);
    // `name` is the rare title, `base` the base type, both identical after a round trip.
    expect(back.slots.find((slot) => slot.slot === "Ring 1")?.item?.base).toBe("Sapphire Ring");
  }, 60_000);

  it("exports the sets on screen as the game's own .build file", async () => {
    const xml = readFileSync(new URL("./fixtures/build.xml", import.meta.url), "utf8");
    await engine.importBuild(xml);
    const { json, path } = await engine.buildExport("Exported Test");
    const build = JSON.parse(json) as Record<string, unknown>;
    // The game's schema: a name and the three lists it loads. A missing one opens in the planner
    // with no tree, gems or gear.
    expect(build.name).toBe("Exported Test");
    expect(Array.isArray(build.passives)).toBe(true);
    expect(Array.isArray(build.skills)).toBe(true);
    expect(Array.isArray(build.inventory_slots)).toBe(true);
    expect((build.passives as unknown[]).length).toBeGreaterThan(10);
    expect((build.skills as unknown[]).length).toBeGreaterThan(0);
    expect((build.inventory_slots as unknown[]).length).toBeGreaterThan(0);
    // A loaded node carries a known id, an item says which slot it fills.
    const passive = (build.passives as Array<Record<string, unknown>>)[0]!;
    expect(typeof passive.id).toBe("string");
    expect(passive.weapon_set === undefined || typeof passive.weapon_set === "number").toBe(true);
    const slot = (build.inventory_slots as Array<Record<string, unknown>>)[0]!;
    expect(typeof slot.inventory_id).toBe("string");
    // Named after the build, with the tree version the game expects, in PoB's own folder.
    expect(path).toMatch(/Exported Test \[\d+\.\d+\]\.build$/);
  }, 60_000);

  it("can select every class the tree offers", async () => {
    // `tree.classes` is keyed by integerId with no 5, so an ipairs scan stops after 4 and hides
    // the rest behind "unknown class".
    const { classes } = await engine.tree();
    const names = classes.map((cls) => cls.name);
    expect(names.length).toBeGreaterThan(4);
    for (const name of names) {
      const result = await engine.selectClass(name);
      expect(result.className).toBe(name);
    }
  }, 120_000);
});

describe("EngineSupervisor without an engine", () => {
  it("fails with a message that says what to run, not a spawn error", async () => {
    const broken = new EngineSupervisor({ pobRoot: "/definitely/not/here" });
    await expect(broken.start()).rejects.toThrow(/pnpm pob/);
  });

  it("surfaces a boot error instead of waiting out the timeout", async () => {
    // A stand-in interpreter: a boot failure the engine itself reports, e.g. vendored Lua that
    // does not parse, must reject with that message rather than look like a slow boot.
    const fake = join(mkdtempSync(join(tmpdir(), "pob-boot-")), "luajit");
    // `exec cat` keeps the child alive after its one line, the way a real boot keeps running.
    writeFileSync(
      fake,
      '#!/bin/sh\necho \'{"id":0,"error":{"message":"boot: bad lua"}}\'\nexec cat\n',
    );
    chmodSync(fake, 0o755);
    const broken = new EngineSupervisor({ luajit: fake, bootTimeoutMs: 60_000 });
    await expect(broken.start()).rejects.toThrow(/boot: bad lua/);
  });
});
