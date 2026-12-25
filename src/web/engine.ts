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
} from "../core/pob/types";
import { decodePobCode, encodePobCode, looksLikeXml } from "../core/pob/code";
import type { Engine } from "../lib/ipc";

/** Boot parses 40 MB of Lua, so the worker starts on first use and never twice. */
let worker: Worker | undefined;
let nextId = 0;
const pending = new Map<number, (reply: { reply: string }) => void>();

function start(): Worker {
  if (worker) return worker;
  const started = new Worker(new URL("./worker.js", import.meta.url), { type: "module" });
  started.onmessage = (event: MessageEvent<{ id: number; reply: string }>) => {
    const resolve = pending.get(event.data.id);
    if (!resolve) return;
    pending.delete(event.data.id);
    resolve(event.data);
  };
  worker = started;
  return started;
}

function send<T>(method: string, params?: Record<string, unknown>): Promise<T> {
  const id = ++nextId;
  const channel = start();
  return new Promise<T>((resolve, reject) => {
    pending.set(id, ({ reply }) => {
      const message = JSON.parse(reply) as { result?: T; error?: { message: string } };
      if (message.error) reject(new Error(message.error.message));
      else resolve(message.result as T);
    });
    channel.postMessage({ id, method, params });
  });
}

export const engine: Engine = {
  ping: () => send<{ pong: boolean; version?: string }>("ping"),
  // The desktop host decodes the code in Rust; here the same bytes come from DecompressionStream.
  importBuild: async (code: string) =>
    send<ImportResult>("import", { code: looksLikeXml(code) ? code : await decodePobCode(code) }),
  setItem: (text: string, slot?: string) =>
    send<EquipResult>("setItem", slot === undefined ? { text } : { text, slot }),
  clearItem: (slot: string) => send<ItemsData>("clearItem", { slot }),
  items: () => send<ItemsData>("items"),
  stats: () => send<{ stats: EngineStats }>("stats"),
  buildCode: async () => encodePobCode((await send<{ xml: string }>("code")).xml),
  buildExport: (name?: string) =>
    send<{ json: string; path: string }>("buildExport", name === undefined ? {} : { name }),
  tree: () => send<TreeData>("tree"),
  allocNode: (id: number) => send<TreeAllocResult>("allocNode", { id }),
  deallocNode: (id: number) => send<TreeAllocResult>("deallocNode", { id }),
  selectClass: (className: string) =>
    send<{ className: string; ascendClassName: string; stats: EngineStats }>("selectClass", {
      className,
    }),
  selectAscendancy: (ascendClassName: string) =>
    send<{ ascendClassName: string; stats: EngineStats }>("selectAscendancy", { ascendClassName }),
  config: () => send<{ sections: ConfigSection[] }>("config"),
  setConfigVar: (key: string, value: string | number | boolean) =>
    send<{ stats: EngineStats }>("setConfigVar", { var: key, value }),
  breakdown: (key: string) =>
    send<{ key: string; lines: string[] }>("breakdown", { key }).then((r) => r.lines),
  skills: () => send<SkillsData>("skills"),
  gems: () => send<{ gems: GemInfo[] }>("gems").then((r) => r.gems),
  craftBases: () => send<{ bases: CraftBase[] }>("craftBases").then((r) => r.bases),
  craftMods: (base: string, ilvl: number, weights?: Record<string, number>) =>
    send<CraftPool>("craftMods", { base, ilvl, ...(weights === undefined ? {} : { weights }) }),
  addSkillGroup: (names: string[], level?: number) =>
    send<SkillsData>("addSkillGroup", level === undefined ? { names } : { names, level }),
  removeSkillGroup: (index: number) => send<SkillsData>("removeSkillGroup", { index }),
  setSkillGroup: (index: number) => send<SkillsData>("setSkillGroup", { index }),
  setGemLevel: (group: number, gem: number, level: number) =>
    send<SkillsData>("setGemLevel", { group, gem, level }),
  setGemQuality: (group: number, gem: number, quality: number) =>
    send<SkillsData>("setGemQuality", { group, gem, quality }),
  setGroupEnabled: (index: number, enabled: boolean) =>
    send<SkillsData>("setGroupEnabled", { index, enabled }),
  renameSkillGroup: (index: number, label: string) =>
    send<SkillsData>("renameSkillGroup", { index, label }),
};
