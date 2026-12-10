import { describe, expect, it } from "vite-plus/test";
import { withAnoint } from "../src/lib/anoint";

const AMULET = `Rarity: Rare
Doom Beads
Lapis Amulet
--------
Item Level: 70
--------
+20 to Intelligence
`;

describe("withAnoint", () => {
  it("appends the line PoB reads off the amulet", () => {
    expect(withAnoint(AMULET, "Paragon")).toContain("+20 to Intelligence\nAllocates Paragon\n");
  });

  it("replaces an existing anoint instead of stacking a second one", () => {
    const once = withAnoint(AMULET, "Paragon");
    const twice = withAnoint(once, "Kaom's Blessing");
    expect(twice.match(/Allocates /g)).toHaveLength(1);
    expect(twice).toContain("Allocates Kaom's Blessing");
    expect(twice).not.toContain("Paragon");
  });

  it("keeps the trailing newline ending and drops carriage returns", () => {
    expect(withAnoint("Rarity: Rare\r\nAmulet\r\n", "Paragon")).toBe(
      "Rarity: Rare\nAmulet\nAllocates Paragon\n",
    );
  });
});
