import { describe, expect, it } from "vite-plus/test";
import { decodePobCode, encodePobCode, looksLikeXml } from "../code";

const XML = '<?xml version="1.0"?><PathOfBuilding2><Build level="92"/></PathOfBuilding2>';

describe("pob codes", () => {
  it("round-trips xml through a PoB code", async () => {
    const code = await encodePobCode(XML);
    // URL-safe alphabet only: these codes travel in Discord/forums untouched.
    expect(code).not.toMatch(/[+/=]/);
    expect(await decodePobCode(code)).toBe(XML);
  });

  it("decodes codes that arrive with +/ (copied from a link rather than a code field)", async () => {
    const bytes = new Uint8Array(
      await new Response(
        new Blob([XML]).stream().pipeThrough(new CompressionStream("deflate")),
      ).arrayBuffer(),
    );
    const base64 = btoa(String.fromCharCode(...bytes));
    expect(await decodePobCode(base64)).toBe(XML);
  });

  it("rejects text that is not a code instead of returning garbage", async () => {
    await expect(decodePobCode("this is not a build")).rejects.toThrow(/not a PoB code/);
  });

  it("recognises raw xml so callers can skip decoding", async () => {
    expect(looksLikeXml(XML)).toBe(true);
    expect(looksLikeXml("  \n<PathOfBuilding2>")).toBe(true);
    expect(looksLikeXml(await encodePobCode(XML))).toBe(false);
  });
});
