import { describe, expect, it, beforeEach } from "vite-plus/test";
import { sameSession } from "../src/lib/related";
import { useHistory, type HistoryEntry } from "../src/store/history";

const RING = "Item Class: Rings\nRarity: Rare\nDoom Loop\nSapphire Ring";
const AMULET = "Item Class: Amulets\nRarity: Rare\nGloom Beads\nGold Amulet";
const BOOTS = "Item Class: Boots\nRarity: Rare\nGale Stride\nSlink Boots";

/** A minute apart, so the window has something to test against. */
function entry(time: string, text = RING): HistoryEntry {
  return {
    id: text.slice(0, 8) + time,
    label: text.split("\n")[2]!,
    text,
    league: "L",
    total: 1,
    checkedAt: time,
    favorite: false,
  };
}

describe("sameSession", () => {
  it("takes what was checked near this item, nearest first", () => {
    const entries = [
      entry("2026-11-29T18:00:00.000Z"),
      entry("2026-11-29T18:02:00.000Z", AMULET),
      entry("2026-11-29T18:01:00.000Z", BOOTS),
    ];
    expect(sameSession(entries, RING).map((e) => e.text)).toEqual([BOOTS, AMULET]);
  });

  it("leaves out a check from another session", () => {
    const entries = [entry("2026-11-29T18:00:00.000Z"), entry("2026-11-29T20:00:00.000Z", AMULET)];
    expect(sameSession(entries, RING)).toEqual([]);
  });

  it("is empty for an item the history has not seen", () => {
    expect(sameSession([entry("2026-11-29T18:00:00.000Z", AMULET)], RING)).toEqual([]);
  });
});

describe("history labels", () => {
  beforeEach(() => useHistory.setState({ entries: [] }));

  it("gives the rows a label the related panel can show", () => {
    useHistory.getState().add({ text: AMULET, league: "L", total: 2 });
    expect(useHistory.getState().entries[0]?.label).toBe("Gloom Beads");
  });
});
