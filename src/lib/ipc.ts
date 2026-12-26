import { invoke } from "@tauri-apps/api/core";
import type {
  ConfigSection,
  CraftBase,
  CraftPool,
  EngineStats,
  EquipResult,
  GemInfo,
  ImportResult,
  ItemsData,
  SkillsData,
  TreeAllocResult,
  TreeData,
} from "../../src/core/pob/types";
import { isTauri } from "./env";

/** Reply shapes are the contract in `core/pob/types`, whichever host answers. */

/** Imported lazily, so a desktop bundle never carries the wasm loader. A desktop checkout has no
 *  wasm, so the desktop build leaves the import out entirely. */
const web = () =>
  __WEB_ENGINE__
    ? import("../web/engine").then((module) => module.engine)
    : Promise.reject(new Error("the browser engine is not built in this bundle"));

async function call<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  try {
    return await invoke<T>(command, args);
  } catch (error) {
    // Rust returns Err(String), which invoke rejects with as-is.
    throw new Error(typeof error === "string" ? error : String(error));
  }
}

const desktop = {
  ping: () => call<{ pong: boolean; version?: string }>("engine_ping"),
  importBuild: (code: string) => call<ImportResult>("engine_import", { code }),
  setItem: (text: string, slot?: string) =>
    call<EquipResult>("engine_set_item", slot === undefined ? { text } : { text, slot }),
  /** Unequip a slot. The reply is the whole grid, already recalculated. */
  clearItem: (slot: string) => call<ItemsData>("engine_clear_item", { slot }),
  items: () => call<ItemsData>("engine_items"),
  stats: () => call<{ stats: EngineStats }>("engine_stats"),
  buildCode: () => call<string>("engine_build_code"),
  /** The game's own .build file; `json` is only set by the browser, which has no folder to write. */
  buildExport: (name?: string) =>
    call<{ json?: string; path: string }>(
      "engine_build_export",
      name === undefined ? {} : { name },
    ),
  tree: () => call<TreeData>("engine_tree"),
  allocNode: (id: number) => call<TreeAllocResult>("engine_alloc_node", { id }),
  deallocNode: (id: number) => call<TreeAllocResult>("engine_dealloc_node", { id }),
  selectClass: (className: string) =>
    call<{ className: string; ascendClassName: string; stats: EngineStats }>(
      "engine_select_class",
      {
        className,
      },
    ),
  selectAscendancy: (ascendClassName: string) =>
    call<{ ascendClassName: string; stats: EngineStats }>("engine_select_ascendancy", {
      ascendClassName,
    }),
  config: () => call<{ sections: ConfigSection[] }>("engine_config"),
  setConfigVar: (key: string, value: string | number | boolean) =>
    call<{ stats: EngineStats }>("engine_set_config_var", { var: key, value }),
  breakdown: (key: string) =>
    call<{ key: string; lines: string[] }>("engine_breakdown", { key }).then((r) => r.lines),
  skills: () => call<SkillsData>("engine_skills"),
  gems: () => call<{ gems: GemInfo[] }>("engine_gems").then((r) => r.gems),
  craftBases: () => call<{ bases: CraftBase[] }>("engine_craft_bases").then((r) => r.bases),
  craftMods: (base: string, ilvl: number, weights?: Record<string, number>) =>
    call<CraftPool>("engine_craft_mods", {
      base,
      ilvl,
      ...(weights === undefined ? {} : { weights }),
    }),
  addSkillGroup: (names: string[], level?: number) =>
    call<SkillsData>("engine_add_skill_group", level === undefined ? { names } : { names, level }),
  removeSkillGroup: (index: number) => call<SkillsData>("engine_remove_skill_group", { index }),
  setSkillGroup: (index: number) => call<SkillsData>("engine_set_skill_group", { index }),
  setGemLevel: (group: number, gem: number, level: number) =>
    call<SkillsData>("engine_set_gem_level", { group, gem, level }),
  setGemQuality: (group: number, gem: number, quality: number) =>
    call<SkillsData>("engine_set_gem_quality", { group, gem, quality }),
  setGroupEnabled: (index: number, enabled: boolean) =>
    call<SkillsData>("engine_set_group_enabled", { index, enabled }),
  renameSkillGroup: (index: number, label: string) =>
    call<SkillsData>("engine_rename_skill_group", { index, label }),
};

export type Engine = typeof desktop;

type Call = (...args: unknown[]) => unknown;

/** A browser has no `invoke`, so the same names resolve against the wasm worker instead. */
const browser = new Proxy({} as Engine, {
  get:
    (_target, name: string) =>
    (...args: unknown[]) =>
      web().then((module) => (module[name as keyof Engine] as Call)(...args)),
});

export const engine: Engine = isTauri ? desktop : browser;
