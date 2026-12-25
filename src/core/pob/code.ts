/** PoB codes are zlib XML in URL-safe base64. HeadlessWrapper stubs Inflate out
 *  (HeadlessWrapper.lua:95-103), so conversion happens here and the engine only sees XML.
 *
 *  `CompressionStream` rather than `node:zlib`, because the same code runs in the browser worker.
 *  `"deflate"` is zlib-wrapped (RFC 1950), which is what PoB codes are. */

const stream = async (bytes: Uint8Array, kind: "deflate" | "inflate"): Promise<Uint8Array> => {
  const transform =
    kind === "deflate" ? new CompressionStream("deflate") : new DecompressionStream("deflate");
  const output = new Blob([bytes as BlobPart]).stream().pipeThrough(transform);
  return new Uint8Array(await new Response(output).arrayBuffer());
};

export async function decodePobCode(code: string): Promise<string> {
  const normalized = code.trim().replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(normalized);
  const bytes = Uint8Array.from(raw, (char) => char.charCodeAt(0));
  try {
    return new TextDecoder().decode(await stream(bytes, "inflate"));
  } catch (error) {
    // Chat clients cut long codes.
    throw new Error(`not a PoB code: ${(error as Error).message}`);
  }
}

export async function encodePobCode(xml: string): Promise<string> {
  const compressed = await stream(new TextEncoder().encode(xml), "deflate");
  let binary = "";
  for (const byte of compressed) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_");
}

/** Build XML, not a PoB code. */
export function looksLikeXml(text: string): boolean {
  const head = text.trimStart();
  return head.startsWith("<?xml") || head.startsWith("<PathOfBuilding");
}
