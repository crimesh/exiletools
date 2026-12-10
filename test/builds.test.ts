import { beforeEach, describe, expect, it } from "vite-plus/test";
import { useSavedBuild } from "../src/store/planner";

beforeEach(() => useSavedBuild.setState({ builds: [], activeId: undefined }));

const store = () => useSavedBuild.getState();

describe("saved builds", () => {
  it("adds an imported build, then saves edits into it", () => {
    store().add("<xml>one</xml>", "Mercenary 98");
    const [build] = store().builds;
    expect(build?.name).toBe("Mercenary 98");
    expect(store().activeId).toBe(build?.id);

    store().saveActive("<xml>edited</xml>");
    expect(store().builds).toHaveLength(1);
    expect(store().builds[0]?.code).toBe("<xml>edited</xml>");
  });

  it("keeps every imported build instead of overwriting the active one", () => {
    store().add("<xml>one</xml>", "Mercenary 98");
    store().add("<xml>two</xml>", "Ranger 40");
    expect(store().builds.map((build) => build.name)).toEqual(["Mercenary 98", "Ranger 40"]);
    expect(store().builds[0]?.code).toBe("<xml>one</xml>");
    expect(store().activeId).toBe(store().builds[1]?.id);
  });

  it("keeps the link a build came from, and drops it once the build is edited", () => {
    store().add("<xml>one</xml>", "Mercenary 98", "https://pobb.in/abc");
    expect(store().builds[0]?.link).toBe("https://pobb.in/abc");
    // An edit means the link no longer serves this build, so it stops being refetched.
    store().saveActive("<xml>edited</xml>");
    expect(store().builds[0]?.link).toBeUndefined();
  });

  it("renames one build and leaves the others alone", () => {
    store().add("<xml>one</xml>", "Huntress 92");
    store().add("<xml>two</xml>", "Huntress 92");
    const [first, second] = store().builds;
    // Two builds imported the same way carry the same name, which is the point of renaming.
    expect(first?.name).toBe(second?.name);
    store().rename(first!.id, "the lightning one");
    expect(store().builds.map((build) => build.name)).toEqual(["the lightning one", "Huntress 92"]);
    // A rename is not a load, the active build does not move.
    expect(store().activeId).toBe(second?.id);
  });

  it("ignores an edit before an import, and a save that changes nothing", () => {
    store().saveActive("<xml/>");
    expect(store().builds).toHaveLength(0);

    store().add("<xml/>", "a");
    const first = store().builds[0]!.savedAt;
    store().saveActive("<xml/>");
    expect(store().builds[0]?.savedAt).toBe(first);
  });

  it("duplicates without stealing the active pointer", () => {
    store().add("<xml/>", "imported build");
    const original = store().activeId;
    store().duplicate(original!);
    expect(store().builds).toHaveLength(2);
    expect(store().activeId).toBe(original);
    expect(store().builds[1]?.name).toBe("imported build copy");
  });

  it("deleting the active build activates another one, so saving cannot land nowhere", () => {
    store().add("<a/>", "first");
    store().duplicate(store().activeId!);
    const second = store().builds[1]!.id;
    store().select(second);
    store().remove(second);
    expect(store().builds).toHaveLength(1);
    expect(store().activeId).toBe(store().builds[0]?.id);
  });
});

describe("loadouts", () => {
  it("keeps several named setups inside one build", () => {
    store().add("<xml>mapping</xml>", "Mercenary");
    store().saveLoadout("mapping", "<xml>mapping</xml>");
    const build = store().builds[0]!;
    expect(build.loadouts?.map((loadout) => loadout.name)).toEqual(["mapping"]);
    // Saving a loadout marks it as the one the live engine state came from.
    expect(build.activeLoadoutId).toBe(build.loadouts?.[0]?.id);

    store().saveLoadout("boss", "<xml>boss</xml>");
    expect(store().builds[0]?.loadouts).toHaveLength(2);
  });

  it("clears the active loadout on an edit", () => {
    store().add("<xml>a</xml>", "a");
    store().saveLoadout("mapping", "<xml>a</xml>");
    expect(store().builds[0]?.activeLoadoutId).toBeDefined();
    store().saveActive("<xml>edited</xml>");
    expect(store().builds[0]?.activeLoadoutId).toBeUndefined();
    // The loadout itself is untouched: it is a snapshot, not the live state.
    expect(store().builds[0]?.loadouts?.[0]?.code).toBe("<xml>a</xml>");
  });

  it("drops a loadout without touching the build or the others", () => {
    store().add("<xml>a</xml>", "a");
    store().saveLoadout("one", "<xml>1</xml>");
    const first = store().builds[0]!.loadouts![0]!.id;
    store().saveLoadout("two", "<xml>2</xml>");
    store().removeLoadout(first);
    expect(store().builds[0]?.loadouts?.map((loadout) => loadout.name)).toEqual(["two"]);
    // "two" was the active one, so deleting "one" must not clear it.
    expect(store().builds[0]?.activeLoadoutId).toBe(store().builds[0]?.loadouts?.[0]?.id);
    expect(store().activeId).toBe(store().builds[0]?.id);
  });

  it("takes the loadout code as the build code", () => {
    store().add("<xml>live</xml>", "a");
    store().saveLoadout("boss", "<xml>boss</xml>");
    const build = store().builds[0]!;
    // The live state is the boss setup here, and switching back must move the stored code too.
    store().useLoadout(build.loadouts![0]!.id);
    expect(store().builds[0]?.code).toBe("<xml>boss</xml>");
    expect(store().builds[0]?.activeLoadoutId).toBe(build.loadouts![0]!.id);
  });

  it("refuses an empty name rather than creating an unnameable chip", () => {
    store().add("<xml>a</xml>", "a");
    store().saveLoadout("   ", "<xml>a</xml>");
    expect(store().builds[0]?.loadouts ?? []).toEqual([]);
  });
});
