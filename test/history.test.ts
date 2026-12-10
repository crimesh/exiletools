import { describe, expect, it, beforeEach } from "vite-plus/test";
import { MAX_ENTRIES, MAX_PRICES, firstLine, useHistory } from "../src/store/history";

const RING = `Item Class: Rings
Rarity: Rare
Doom Loop
Sapphire Ring
--------
Requirements: Level: 45
--------
+18% to Fire Resistance
--------`;

const AMULET = `Item Class: Amulets
Rarity: Rare
Gloom Beads
Gold Amulet`;

beforeEach(() => useHistory.setState({ entries: [] }));

describe("firstLine", () => {
  it("skips the header lines and takes the item name", () => {
    expect(firstLine(RING)).toBe("Doom Loop");
    expect(firstLine(AMULET)).toBe("Gloom Beads");
  });

  it("falls back to a label rather than an empty string", () => {
    expect(firstLine("")).toBe("unknown item");
    // Every line is a header, so there is no name to use.
    expect(firstLine("Item Class: Rings\nRarity: Rare")).toBe("unknown item");
  });
});

describe("useHistory", () => {
  it("adds a check with a stable id, newest first", () => {
    const { add } = useHistory.getState();
    add({ text: RING, league: "Runes of Aldur", total: 3 });
    add({ text: AMULET, league: "Runes of Aldur", total: 12 });
    const entries = useHistory.getState().entries;
    expect(entries).toHaveLength(2);
    expect(entries[0]?.label).toBe("Gloom Beads");
    expect(entries[0]?.checkedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });

  it("updates a re-checked item instead of duplicating it, keeping its favourite flag", () => {
    const { add, toggleFavorite } = useHistory.getState();
    add({ text: RING, league: "Runes of Aldur", total: 3 });
    const id = useHistory.getState().entries[0]!.id;
    toggleFavorite(id);
    add({ text: RING, league: "Runes of Aldur", total: 9 });

    const entries = useHistory.getState().entries;
    expect(entries).toHaveLength(1);
    expect(entries[0]?.total).toBe(9);
    expect(entries[0]?.favorite).toBe(true);
  });

  it("renames, favourites and deletes", () => {
    const { add } = useHistory.getState();
    add({ text: RING, league: "L", total: 1 });
    const id = useHistory.getState().entries[0]!.id;
    useHistory.getState().rename(id, "my ring");
    expect(useHistory.getState().entries[0]?.label).toBe("my ring");
    useHistory.getState().toggleFavorite(id);
    expect(useHistory.getState().entries[0]?.favorite).toBe(true);
    useHistory.getState().remove(id);
    expect(useHistory.getState().entries).toHaveLength(0);
  });

  it("caps the list, dropping the oldest", () => {
    const { add } = useHistory.getState();
    for (let i = 0; i < MAX_ENTRIES + 5; i++) add({ text: `${RING}\n${i}`, league: "L", total: i });
    const entries = useHistory.getState().entries;
    expect(entries).toHaveLength(MAX_ENTRIES);
    expect(entries[0]?.total).toBe(MAX_ENTRIES + 4);
  });

  it("keeps the earlier counts, so a re-check is a series rather than a replace", () => {
    const { add } = useHistory.getState();
    add({ text: RING, league: "L", total: 3 });
    add({ text: RING, league: "L", total: 5 });
    add({ text: RING, league: "L", total: 4 });
    const [entry] = useHistory.getState().entries;
    // The current total stays out of `prices`. The two before it are the history.
    expect(entry?.total).toBe(4);
    expect(entry?.prices?.map((point) => point.total)).toEqual([3, 5]);
    expect(entry?.prices?.[0]?.at).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });

  it("does not spend a data point on an unchanged count", () => {
    const { add } = useHistory.getState();
    add({ text: RING, league: "L", total: 7 });
    add({ text: RING, league: "L", total: 7 });
    expect(useHistory.getState().entries[0]?.prices).toEqual([]);
  });

  it("caps the series and keeps the newest points", () => {
    const { add } = useHistory.getState();
    for (let i = 1; i <= MAX_PRICES + 5; i++) add({ text: RING, league: "L", total: i });
    const prices = useHistory.getState().entries[0]?.prices ?? [];
    expect(prices).toHaveLength(MAX_PRICES);
    // The newest total is the entry's own. `prices` holds the twelve before it.
    expect(useHistory.getState().entries[0]?.total).toBe(MAX_PRICES + 5);
    expect(prices.at(-1)?.total).toBe(MAX_PRICES + 4);
  });

  it("starts a re-added entry from its own numbers, not a stranger's", () => {
    const { add, remove } = useHistory.getState();
    add({ text: RING, league: "L", total: 3 });
    const id = useHistory.getState().entries[0]!.id;
    remove(id);
    add({ text: RING, league: "L", total: 9 });
    expect(useHistory.getState().entries[0]?.prices).toEqual([]);
  });

  it("keeps a user rename when the same item is checked again", () => {
    const { add, rename } = useHistory.getState();
    add({ text: RING, league: "L", total: 1 });
    const id = useHistory.getState().entries[0]!.id;
    rename(id, "keeper");
    add({ text: RING, league: "L", total: 2 });
    expect(useHistory.getState().entries[0]?.label).toBe("keeper");
  });
});
