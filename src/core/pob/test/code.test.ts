import { describe, expect, it } from "vite-plus/test";
import { deflateSync } from "node:zlib";
import { decodePobCode, encodePobCode, looksLikeXml } from "../code";

const XML = '<?xml version="1.0"?><PathOfBuilding2><Build level="92"/></PathOfBuilding2>';

describe("pob codes", () => {
  it("round-trips xml through a PoB code", () => {
    const code = encodePobCode(XML);
    // URL-safe alphabet only: these codes travel in Discord/forums untouched.
    expect(code).not.toMatch(/[+/=]/);
    expect(decodePobCode(code)).toBe(XML);
  });

  it("decodes codes that arrive with +/ (copied from a link rather than a code field)", () => {
    const code = deflateSync(Buffer.from(XML)).toString("base64");
    expect(decodePobCode(code)).toBe(XML);
  });

  it("rejects text that is not a code instead of returning garbage", () => {
    expect(() => decodePobCode("this is not a build")).toThrow(/not a PoB code/);
  });

  it("recognises raw xml so callers can skip decoding", () => {
    expect(looksLikeXml(XML)).toBe(true);
    expect(looksLikeXml("  \n<PathOfBuilding2>")).toBe(true);
    expect(looksLikeXml(encodePobCode(XML))).toBe(false);
  });
});
