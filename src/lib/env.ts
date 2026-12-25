import { writeText } from "@tauri-apps/plugin-clipboard-manager";
import { fetch as tauriFetch } from "@tauri-apps/plugin-http";
import { openUrl } from "@tauri-apps/plugin-opener";

/** Requests go through the Tauri HTTP plugin: a webview request to pathofexile.com is CORS
 *  blocked. A browser dev server falls back to platform fetch. */
export const isTauri = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

export const appFetch = (isTauri ? tauriFetch : globalThis.fetch) as typeof globalThis.fetch;

/** Hand a URL to the system browser. A dev server tab has no opener plugin, it opens a tab. */
export const openExternal = (url: string): Promise<unknown> =>
  isTauri ? openUrl(url) : Promise.resolve(window.open(url, "_blank", "noopener"));

/** Put text on the clipboard. The overlay never takes focus, so `navigator.clipboard` is
 *  unreliable there. Both windows go through the plugin. */
export const copyText = async (text: string): Promise<void> => {
  if (isTauri) await writeText(text);
  else await navigator.clipboard.writeText(text);
};

/** A browser cannot pick a folder, so a file it makes is handed to the download shelf. */
export const download = (name: string, body: string, type = "application/json"): void => {
  const url = URL.createObjectURL(new Blob([body], { type }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  // Revoked on the next tick: the click has to read it first.
  setTimeout(() => URL.revokeObjectURL(url), 0);
};
