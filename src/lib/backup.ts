import { invoke } from "@tauri-apps/api/core";
import { useHistory } from "../store/history";
import { useSavedBuild } from "../store/planner";
import { useSettings } from "../store/settings";
import { useWaystones } from "../store/waystone";
import { isTauri } from "./env";

/** The persisted stores, by their localStorage key and the store that owns it. */
const STORES = {
  "exiletools.history": useHistory,
  "exiletools.builds": useSavedBuild,
  "exiletools.waystone": useWaystones,
  "exiletools.settings": useSettings,
} as const;

export type StoreKey = keyof typeof STORES;

/** One file, one version. A future shape bumps this rather than guessing at an old one. */
export interface Backup {
  version: 1;
  savedAt: string;
  /** zustand's own envelope per key, copied verbatim: the stores are moved, not reinterpreted. */
  stores: Partial<Record<StoreKey, string>>;
}

const MISSING = "a browser tab cannot write a file, this needs the desktop app";

function read(key: StoreKey): string | undefined {
  try {
    return localStorage.getItem(key) ?? undefined;
  } catch {
    return undefined;
  }
}

/** Every store the app has, keys verbatim. Empty stores are left out, they carry nothing. */
export function snapshot(): Backup {
  const stores: Partial<Record<StoreKey, string>> = {};
  for (const key of Object.keys(STORES) as StoreKey[]) {
    const value = read(key);
    if (value !== undefined) stores[key] = value;
  }
  return { version: 1, savedAt: new Date().toISOString(), stores };
}

/** A stored value a store can actually rehydrate from: zustand's `{ state, version }`. */
function usable(value: unknown): value is string {
  if (typeof value !== "string") return false;
  try {
    const parsed: unknown = JSON.parse(value);
    return typeof parsed === "object" && parsed !== null && "state" in parsed;
  } catch {
    return false;
  }
}

/** Writes a backup into localStorage, then has the stores read it back so the import lands now.
 *  A value this build cannot use is skipped, a bad one kills the app before any UI can fix it. */
export async function restore(raw: string): Promise<{ restored: StoreKey[]; skipped: StoreKey[] }> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error("not a JSON file");
  }
  if (typeof parsed !== "object" || parsed === null) throw new Error("not a backup file");
  const { version, stores } = parsed as Partial<Backup>;
  if (version !== 1) throw new Error(`unknown backup version: ${String(version)}`);
  if (typeof stores !== "object" || stores === null) throw new Error("no stores in this file");
  const restored: StoreKey[] = [];
  const skipped: StoreKey[] = [];
  for (const key of Object.keys(STORES) as StoreKey[]) {
    if (!(key in stores)) continue;
    const value = (stores as Record<string, unknown>)[key];
    if (!usable(value)) {
      skipped.push(key);
      continue;
    }
    localStorage.setItem(key, value);
    restored.push(key);
  }
  // Only after every write: a store rehydrating as it is written would read the old envelope.
  for (const key of restored) await STORES[key].persist.rehydrate();
  return { restored, skipped };
}

/** `2026-12-03T22-15` sorts and needs no escaping in a file name. */
function stamp(): string {
  return new Date().toISOString().slice(0, 16).replace(/:/g, "-");
}

/** Writes the file and answers where it landed. */
export async function exportFile(): Promise<string> {
  if (!isTauri) throw new Error(MISSING);
  return invoke<string>("data_export", {
    name: stamp(),
    json: JSON.stringify(snapshot(), null, 2),
  });
}

/** The file picker is the webview's own, so no plugin is needed to read a file back. */
export function pickFile(): Promise<string> {
  return new Promise((resolve, reject) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "application/json,.json";
    // Never attached: a file input opens its panel without being in the document.
    input.onchange = () => {
      const file = input.files?.[0];
      if (file === undefined) return reject(new Error("no file picked"));
      file.text().then(resolve, reject);
    };
    input.oncancel = () => reject(new Error("cancelled"));
    input.click();
  });
}
