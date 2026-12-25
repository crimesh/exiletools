import { appFetch, isTauri } from "./env";

/**
 * Every site Path of Building imports from, `vendor/pob/src/Modules/BuildSiteTools.lua`: a link
 * pattern and the URL that serves the build raw. Ordered by how often a build comes from each,
 * as the placeholders list them. Raw is a code or XML, the engine decodes both.
 */
const SITES: Array<[RegExp, string]> = [
  [/^https?:\/\/pobb\.in\/([^/]+)\/?$/, "https://pobb.in/$1/xml"],
  [/^https?:\/\/poe2?\.ninja\/.*?\/?pob\/(.+)$/, "https://poe.ninja/poe2/pob/raw/$1"],
  [/^https?:\/\/(?:www\.)?maxroll\.gg\/poe2\/pob\/(.+)$/, "https://maxroll.gg/poe2/api/pob/$1"],
  [/^https?:\/\/poe2db\.tw\/pob\/(.+)$/, "https://poe2db.tw/pob/$1/raw"],
  [/^https?:\/\/pastebin\.com\/([^/]+)\/?$/, "https://pastebin.com/raw/$1"],
  [/^https?:\/\/(?:www\.)?pastebinp\.com\/([^/]+)\/?$/, "https://pastebinp.com/raw/$1"],
  // shortcut: rentry's raw path is copied from PoB and unverified, its `paste/` route answers 404
  // today. Upgrade when a rentry link is seen importing.
  [/^https?:\/\/rentry\.co\/([^/]+)\/?$/, "https://rentry.co/paste/$1/raw"],
];

/** Where a pasted link's build lives, or undefined when the paste is a code already. */
export function sourceUrl(text: string): string | undefined {
  const paste = text.trim();
  for (const [pattern, url] of SITES) {
    const id = pattern.exec(paste)?.[1];
    if (id !== undefined) return url.replace("$1", id);
  }
  return undefined;
}

/** A link becomes the build it points at. Anything else is passed to the engine as-is. */
export async function importText(text: string): Promise<string> {
  const url = sourceUrl(text);
  if (url === undefined) {
    // A page decodes as base64 and fails on its colon, which reads as a broken code. Say otherwise.
    if (/^https?:\/\//i.test(text.trim())) {
      throw new Error("that is not a PoB link, paste a build code instead");
    }
    return text;
  }
  // Every site here answers without an allow-origin header, so only the desktop can read one.
  if (!isTauri) throw new Error("a browser cannot open that link, paste the build code instead");
  const response = await appFetch(url);
  if (!response.ok) {
    const host = new URL(url).hostname;
    throw new Error(`${host} answered ${response.status} for that link`);
  }
  return response.text();
}

/** pobb.in takes the code as the POST body and answers with the id, no API key (its postUrl). */
export async function shareBuild(code: string): Promise<string> {
  if (!isTauri) throw new Error("a browser cannot upload to pobb.in, copy the code instead");
  const response = await appFetch("https://pobb.in/pob/", {
    method: "POST",
    headers: { "Content-Type": "text/plain" },
    body: code.trim(),
  });
  // Never `.trim()` the body before the status check: an error page is not an id.
  const id = response.ok ? (await response.text()).trim() : "";
  if (id === "") throw new Error(`pobb.in answered ${response.status} for the upload`);
  const link = `https://pobb.in/${id}`;
  // Uploading is not publishing: a body pobb.in could not parse still answers with an id that
  // serves a 404 forever, so one GET tells the two apart.
  const check = await appFetch(`${link}/xml`);
  if (!check.ok) throw new Error(`pobb.in accepted the upload but serves no build at ${link}`);
  return link;
}

/** `?b=` is a whole PoB code, so a build travels as a URL without any server of ours. */
const SHARED = "b";

/** The code a `?b=` link carries, or undefined when the page was opened normally. */
export function sharedCode(): string | undefined {
  const code = new URLSearchParams(window.location.search).get(SHARED);
  return code === null || code === "" ? undefined : code;
}

/** Drop it from the address bar after the import, so a reload keeps what the user then edits. */
export function forgetShared(): void {
  const url = new URL(window.location.href);
  if (!url.searchParams.has(SHARED)) return;
  url.searchParams.delete(SHARED);
  window.history.replaceState(null, "", url);
}

/** The link that would hand this code to someone else. */
export function sharedLink(code: string): string {
  const url = new URL(window.location.href);
  url.search = "";
  url.searchParams.set(SHARED, code);
  return url.toString();
}
