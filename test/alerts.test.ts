import { describe, expect, it } from "vite-plus/test";
import { ALERTS, MAX_SOUND_BYTES, readSoundFile } from "../src/lib/alerts";

describe("ALERTS", () => {
  it("names the file it plays, so the built-in is found without a path table", () => {
    expect(ALERTS.map((alert) => alert.file)).toEqual(["levelup", "death"]);
  });
});

describe("readSoundFile", () => {
  /** Only `size` and `name` are read before the rejection, so a stub is enough. */
  const file = (size: number) => ({ size, name: "x.ogg" }) as File;

  it("refuses a file too big for localStorage before reading a byte of it", async () => {
    await expect(readSoundFile(file(MAX_SOUND_BYTES + 1))).rejects.toThrow("is over 2 MB");
  });

  it("accepts a file at the limit", async () => {
    // No FileReader in node. The read itself fails, which is past the size check.
    const error = await readSoundFile(file(MAX_SOUND_BYTES)).catch((err: unknown) => err);
    expect(String(error)).not.toContain("is over");
  });
});
