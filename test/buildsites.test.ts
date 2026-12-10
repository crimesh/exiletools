import { describe, expect, it } from "vite-plus/test";
import { importText, sourceUrl } from "../src/lib/buildsites";

/**
 * Site table copied from `vendor/pob/src/Modules/BuildSiteTools.lua`. A wrong pattern makes a
 * paste fail as a decode error, which names nothing.
 */
describe("link recognition", () => {
  it("maps every site PoB imports from to its raw url", () => {
    expect(sourceUrl("https://maxroll.gg/poe2/pob/abc123")).toBe(
      "https://maxroll.gg/poe2/api/pob/abc123",
    );
    expect(sourceUrl("https://pobb.in/78aZ52hLuZBn")).toBe("https://pobb.in/78aZ52hLuZBn/xml");
    expect(sourceUrl("https://poe.ninja/poe2/pob/abc")).toBe("https://poe.ninja/poe2/pob/raw/abc");
    expect(sourceUrl("https://poe2db.tw/pob/abc")).toBe("https://poe2db.tw/pob/abc/raw");
    expect(sourceUrl("https://pastebin.com/abc")).toBe("https://pastebin.com/raw/abc");
    expect(sourceUrl("https://pastebinp.com/abc")).toBe("https://pastebinp.com/raw/abc");
    expect(sourceUrl("https://rentry.co/abc")).toBe("https://rentry.co/paste/abc/raw");
  });

  it("passes a code, XML and an unknown link through untouched", () => {
    for (const paste of ["eNqrBgAAAgAB", '<?xml version="1.0"?>', "https://example.com/abc"]) {
      expect(sourceUrl(paste)).toBeUndefined();
    }
  });

  it("says a page is not a build link, instead of failing to decode the url", async () => {
    for (const page of [
      "https://poe.ninja/poe2/builds/standard/character/abc-3257/Movk_Hunt",
      "https://maxroll.gg/poe2/build-guides/minion-army-acolyte-of-chayula-build-guide",
      "https://maxroll.gg/poe2/planner/bi99mf0q",
      "https://example.com/abc",
    ]) {
      await expect(importText(page)).rejects.toThrow("that is not a PoB link");
    }
  });

  it("ignores the surrounding whitespace a paste arrives with", () => {
    expect(sourceUrl("  https://pobb.in/78aZ52hLuZBn\n")).toBe("https://pobb.in/78aZ52hLuZBn/xml");
  });
});
