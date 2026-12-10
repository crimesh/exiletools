import { deflateSync, inflateSync } from "node:zlib";

/** PoB codes are zlib XML in URL-safe base64. HeadlessWrapper stubs Inflate out
 * (HeadlessWrapper.lua:95-103), so conversion happens here and the engine only sees XML. */

export function decodePobCode(code: string): string {
  const normalized = code.trim().replace(/-/g, "+").replace(/_/g, "/");
  const buffer = Buffer.from(normalized, "base64");
  try {
    return inflateSync(buffer).toString("utf8");
  } catch (error) {
    // Chat clients cut long codes.
    throw new Error(`not a PoB code: ${(error as Error).message}`);
  }
}

export function encodePobCode(xml: string): string {
  return deflateSync(Buffer.from(xml, "utf8"))
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_");
}

/** Build XML, not a PoB code. */
export function looksLikeXml(text: string): boolean {
  const head = text.trimStart();
  return head.startsWith("<?xml") || head.startsWith("<PathOfBuilding");
}
