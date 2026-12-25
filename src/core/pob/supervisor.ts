import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { decodePobCode, encodePobCode, looksLikeXml } from "./code";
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
} from "./types";

export type * from "./types";

export interface EngineOptions {
  /** LuaJIT binary. Default: the `luajit` on PATH. */
  luajit?: string;
  /** Vendored PoB root, holding src/ and runtime/lua/. Default: <repo>/vendor/pob. */
  pobRoot?: string;
  /** 40 MB of Lua parses in ~1.5 s, the rest is CI headroom. */
  bootTimeoutMs?: number;
  /** A hung calc must never wedge the caller. */
  requestTimeoutMs?: number;
  /** Engine stderr, one line at a time. */
  onLog?: (line: string) => void;
}

interface Pending {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  timer: NodeJS.Timeout;
}

const DEFAULT_BOOT_TIMEOUT = 30_000;
const DEFAULT_REQUEST_TIMEOUT = 30_000;

/** Strips the script path Lua prefixes, which leaks the home directory. */
function cleanError(message: string | undefined): string {
  return (message ?? "engine error")
    .replace(/^.*?[/\\]lua[/\\][^:]*:\d+: /, "")
    .replace(/^engine\.lua:\d+: /, "");
}

function packageRoot(): string {
  return dirname(fileURLToPath(import.meta.url));
}

/** One long-lived PoB process: line-delimited JSON, serialized requests (one global `build`
 * table), ~120 MB. */
export class EngineSupervisor {
  private child: ChildProcessWithoutNullStreams | undefined;
  private readonly pending = new Map<number, Pending>();
  private nextId = 1;
  private buffer = "";
  private ready: Promise<void> | undefined;
  private closed = false;
  private readonly options: Required<Omit<EngineOptions, "onLog">> & {
    onLog: (line: string) => void;
  };
  private queue: Promise<unknown> = Promise.resolve();

  constructor(options: EngineOptions = {}) {
    this.options = {
      luajit: options.luajit ?? "luajit",
      pobRoot: options.pobRoot ?? join(packageRoot(), "..", "..", "..", "vendor", "pob"),
      bootTimeoutMs: options.bootTimeoutMs ?? DEFAULT_BOOT_TIMEOUT,
      requestTimeoutMs: options.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT,
      onLog: options.onLog ?? (() => {}),
    };
  }

  /** Boot once. Concurrent callers share the same promise. */
  async start(): Promise<void> {
    if (!this.ready) this.ready = this.boot();
    return this.ready;
  }

  private async boot(): Promise<void> {
    const srcDir = join(this.options.pobRoot, "src");
    const engineLua = join(packageRoot(), "lua", "engine.lua");
    for (const [label, path] of [
      ["PoB", srcDir],
      ["engine.lua", engineLua],
    ] as const) {
      if (!existsSync(path)) {
        throw new Error(
          `${label} missing at ${path}: run \`pnpm pob\` (and check src/core/pob/lua/engine.lua)`,
        );
      }
    }

    // Launch.lua needs runtime/lua (xml, dkjson, base64) and our lua/ (shim, lua-utf8).
    // sha1 is a package directory, hence `?/init.lua`.
    const luaPath = [
      join(packageRoot(), "lua", "?.lua"),
      join(this.options.pobRoot, "runtime", "lua", "?.lua"),
      join(this.options.pobRoot, "runtime", "lua", "?", "init.lua"),
      ";;",
    ].join(";");
    const child = spawn(this.options.luajit, [engineLua], {
      cwd: srcDir,
      env: { ...process.env, LUA_PATH: luaPath, LUA_CPATH: ";;" },
      stdio: ["pipe", "pipe", "pipe"],
    }) as ChildProcessWithoutNullStreams;
    this.child = child;

    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => this.onStdout(chunk));
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk: string) => {
      for (const line of chunk.split("\n")) if (line.trim() !== "") this.options.onLog(line);
    });

    child.on("exit", (code, signal) => {
      this.closed = true;
      const error = new Error(
        `pob engine exited (code ${code ?? "null"}, signal ${signal ?? "none"})`,
      );
      for (const [, pending] of this.pending) {
        clearTimeout(pending.timer);
        pending.reject(error);
      }
      this.pending.clear();
      // Same reason as below: a crash mid-boot must not look like a timeout.
      this.bootWaiter?.failed(error.message);
      this.bootWaiter = undefined;
    });

    // Readiness is id 0. A boot error rejects here too, so a parse failure reads as the Lua
    // message rather than a timeout.
    await new Promise<void>((resolveReady, rejectReady) => {
      const timer = setTimeout(() => {
        rejectReady(new Error(`pob engine did not boot within ${this.options.bootTimeoutMs}ms`));
        this.child?.kill();
      }, this.options.bootTimeoutMs);
      this.bootWaiter = {
        ready: () => {
          clearTimeout(timer);
          resolveReady();
        },
        failed: (message) => {
          clearTimeout(timer);
          rejectReady(new Error(cleanError(message)));
          this.child?.kill();
        },
      };
    });
  }

  private bootWaiter: { ready: () => void; failed: (message: string) => void } | undefined;

  private onStdout(chunk: string): void {
    this.buffer += chunk;
    let newline = this.buffer.indexOf("\n");
    while (newline !== -1) {
      const line = this.buffer.slice(0, newline);
      this.buffer = this.buffer.slice(newline + 1);
      if (line.trim() !== "") this.onMessage(line);
      newline = this.buffer.indexOf("\n");
    }
  }

  private onMessage(line: string): void {
    let message: { id?: number; result?: unknown; error?: { message?: string } };
    try {
      message = JSON.parse(line);
    } catch {
      // A stray print that escaped the stderr redirect.
      this.options.onLog(line);
      return;
    }
    if (message.id === 0) {
      const waiter = this.bootWaiter;
      this.bootWaiter = undefined;
      if (message.error) waiter?.failed(message.error.message ?? "boot failed");
      else waiter?.ready();
      return;
    }
    const pending = message.id === undefined ? undefined : this.pending.get(message.id);
    if (!pending || message.id === undefined) return;
    this.pending.delete(message.id);
    clearTimeout(pending.timer);
    if (message.error) pending.reject(new Error(cleanError(message.error.message)));
    else pending.resolve(message.result);
  }

  /** Send one request: rejects on engine error, timeout or a dead process. */
  private send<T>(method: string, params?: unknown): Promise<T> {
    const run = async (): Promise<T> => {
      if (this.closed || !this.child) throw new Error("pob engine is not running");
      const id = this.nextId++;
      const payload = JSON.stringify({ id, method, ...(params === undefined ? {} : { params }) });
      const response = new Promise<T>((resolveSend, rejectSend) => {
        const timer = setTimeout(() => {
          this.pending.delete(id);
          rejectSend(
            new Error(`engine timeout after ${this.options.requestTimeoutMs}ms: ${method}`),
          );
        }, this.options.requestTimeoutMs);
        this.pending.set(id, {
          resolve: resolveSend as (value: unknown) => void,
          reject: rejectSend,
          timer,
        });
      });
      this.child.stdin.write(`${payload}\n`);
      return response;
    };
    // Chain onto the queue so engine state changes are strictly ordered.
    const result = this.queue.then(run, run);
    this.queue = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }

  async ping(): Promise<{ pong: boolean; version: string | undefined }> {
    return this.send("ping");
  }

  /** Import a PoB code or raw build XML, returns the recalculated stats. */
  async importBuild(codeOrXml: string): Promise<ImportResult> {
    const xml = looksLikeXml(codeOrXml) ? codeOrXml : await decodePobCode(codeOrXml);
    return this.send("import", { code: xml });
  }

  /** Equip copied item text. Slot is inferred from the base unless given. */
  async setItem(text: string, slot?: string): Promise<EquipResult> {
    return this.send("setItem", slot === undefined ? { text } : { text, slot });
  }

  /** Unequip a slot, replies with the recalculated grid. */
  async clearItem(slot: string): Promise<ItemsData> {
    return this.send("clearItem", { slot });
  }

  /** Every gear slot and the item in it. */
  async items(): Promise<ItemsData> {
    return this.send("items");
  }

  async setConfig(mods: readonly string[]): Promise<{ stats: EngineStats }> {
    return this.send("setConfig", { mods });
  }

  /** Full passive tree: geometry, groups, classes, allocations. */
  async tree(): Promise<TreeData> {
    return this.send<TreeData>("tree");
  }

  /** Allocates the node *and the path to it*, so the reply lists every allocated id. */
  async allocNode(id: number): Promise<TreeAllocResult> {
    return this.send("allocNode", { id });
  }

  async deallocNode(id: number): Promise<TreeAllocResult> {
    return this.send("deallocNode", { id });
  }

  async selectClass(
    className: string,
  ): Promise<{ className: string; ascendClassName: string; stats: EngineStats }> {
    return this.send("selectClass", { className });
  }

  /** Inside the current class, '' clears it. */
  async selectAscendancy(
    ascendClassName: string,
  ): Promise<{ ascendClassName: string; stats: EngineStats }> {
    return this.send("selectAscendancy", { ascendClassName });
  }

  /** PoB's config options and their current values. */
  async config(): Promise<{ sections: ConfigSection[] }> {
    return this.send("config");
  }

  /** Set one config option, its type from PoB's own table. */
  async setConfigVar(
    key: string,
    value: string | number | boolean,
  ): Promise<{ stats: EngineStats }> {
    return this.send("setConfigVar", { var: key, value });
  }

  async skills(): Promise<SkillsData> {
    return this.send("skills");
  }

  /** Every levelable gem, so the UI needs no copy of PoB's table. */
  async gems(): Promise<GemInfo[]> {
    const result = await this.send<{ gems: GemInfo[] }>("gems");
    return result.gems;
  }

  /** Armour and jewellery bases the crafting screen can price. */
  async craftBases(): Promise<CraftBase[]> {
    const result = await this.send<{ bases: CraftBase[] }>("craftBases");
    return result.bases;
  }

  /** Mod tiers a rare of this base can roll at this ilvl, weighted. */
  async craftMods(
    base: string,
    ilvl: number,
    weights?: Record<string, number>,
  ): Promise<CraftPool> {
    return this.send("craftMods", { base, ilvl, ...(weights === undefined ? {} : { weights }) });
  }

  /** Adds one socket group (a link): first name is the skill, then supports. */
  async addSkillGroup(names: readonly string[], level?: number): Promise<SkillsData> {
    return this.send("addSkillGroup", level === undefined ? { names } : { names, level });
  }

  async removeSkillGroup(index: number): Promise<SkillsData> {
    return this.send("removeSkillGroup", { index });
  }

  /** Which group the calcs tab reads, i.e. what the user sees as "the" DPS. */
  async setSkillGroup(index: number): Promise<SkillsData> {
    return this.send("setSkillGroup", { index });
  }

  async setGemLevel(group: number, gem: number, level: number): Promise<SkillsData> {
    return this.send("setGemLevel", { group, gem, level });
  }

  /** PoB's own quality mods do the work. */
  async setGemQuality(group: number, gem: number, quality: number): Promise<SkillsData> {
    return this.send("setGemQuality", { group, gem, quality });
  }

  /** The checkbox in PoB's skills tab: enable or disable a socket group. */
  async setGroupEnabled(index: number, enabled: boolean): Promise<SkillsData> {
    return this.send("setGroupEnabled", { index, enabled });
  }

  /** Rename a socket group, e.g. "mapping clear" or "boss single target". */
  async renameSkillGroup(index: number, label: string): Promise<SkillsData> {
    return this.send("renameSkillGroup", { index, label });
  }

  /** PoB's own explanation of a number, colour codes stripped. Show its text, do not
   * reimplement it. */
  async breakdown(key: string): Promise<string[]> {
    const result = await this.send<{ key: string; lines: string[] }>("breakdown", { key });
    return result.lines;
  }

  /** The curated stat sheet the UI renders. */
  async stats(): Promise<EngineStats> {
    const result = await this.send<{ stats: EngineStats }>("stats");
    return result.stats;
  }

  /** Arbitrary output keys: the parity test asks for exactly the keys a build file recorded. */
  async statsFor(keys: readonly string[]): Promise<EngineStats> {
    const result = await this.send<{ stats: EngineStats }>("stats", { keys });
    return result.stats;
  }

  /** Current build as a shareable PoB code. */
  async buildCode(): Promise<string> {
    const result = await this.send<{ xml: string }>("code");
    return await encodePobCode(result.xml);
  }

  /** The game's `.build` file for the sets on screen, plus where PoB puts it. */
  async buildExport(name?: string): Promise<{ json: string; path: string }> {
    return this.send<{ json: string; path: string }>(
      "buildExport",
      name === undefined ? {} : { name },
    );
  }

  async stop(): Promise<void> {
    if (!this.child || this.closed) return;
    try {
      await this.send("shutdown");
    } catch {
      // Engine already gone. The kill below is what matters.
    }
    this.child.kill();
    this.child = undefined;
    this.closed = true;
  }
}
