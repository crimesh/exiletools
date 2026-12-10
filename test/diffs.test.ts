import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import type { BuildDiff } from "../src/lib/compare";

const compareAgainstBuild = vi.fn<(text: string) => Promise<BuildDiff>>();
const compareAllAgainstBuild =
  vi.fn<
    (texts: readonly string[], onRow: (index: number, row: unknown) => void) => Promise<void>
  >();
vi.mock("../src/lib/compare", () => ({
  compareAgainstBuild: (text: string) => compareAgainstBuild(text),
  compareAllAgainstBuild: (
    texts: readonly string[],
    onRow: (index: number, row: { diff?: BuildDiff; error?: string }) => void,
  ) => compareAllAgainstBuild(texts, onRow as unknown as (index: number, row: unknown) => void),
}));

const { useBuildDiffs } = await import("../src/store/diffs");

const DIFF: BuildDiff = {
  slot: "Helmet",
  name: "Doom Coil",
  replaced: "Old Hat",
  replacedRaw: undefined,
  diffs: [],
};

beforeEach(() => {
  useBuildDiffs.setState({ diffs: {} });
  compareAgainstBuild.mockReset();
});

describe("per-row build diffs", () => {
  it("keeps a comparison for each row instead of one at a time", async () => {
    compareAgainstBuild.mockResolvedValue(DIFF);
    useBuildDiffs.getState().toggle("helmet text", "a");
    useBuildDiffs.getState().toggle("ring text", "b");
    await vi.waitFor(() => expect(useBuildDiffs.getState().diffs.b?.result).toEqual(DIFF));
    expect(useBuildDiffs.getState().diffs.a?.result).toEqual(DIFF);
    expect(compareAgainstBuild).toHaveBeenCalledWith("ring text");
  });

  it("shows the row as pending until the engine answers", async () => {
    let release: (diff: BuildDiff) => void = () => {};
    compareAgainstBuild.mockReturnValue(new Promise((resolve) => (release = resolve)));
    useBuildDiffs.getState().toggle("text", "a");
    expect(useBuildDiffs.getState().diffs.a).toEqual({ pending: true });
    release(DIFF);
    await vi.waitFor(() => expect(useBuildDiffs.getState().diffs.a?.pending).toBeUndefined());
  });

  it("ignores a second click while the first is still running", () => {
    compareAgainstBuild.mockReturnValue(new Promise(() => {}));
    useBuildDiffs.getState().toggle("text", "a");
    useBuildDiffs.getState().toggle("text", "a");
    expect(compareAgainstBuild).toHaveBeenCalledTimes(1);
  });

  it("drops one row without touching the others", async () => {
    compareAgainstBuild.mockResolvedValue(DIFF);
    useBuildDiffs.getState().toggle("text", "a");
    useBuildDiffs.getState().toggle("text", "b");
    await vi.waitFor(() => expect(useBuildDiffs.getState().diffs.b?.result).toEqual(DIFF));
    useBuildDiffs.getState().toggle("text", "a");
    expect(Object.keys(useBuildDiffs.getState().diffs)).toEqual(["b"]);
  });

  it("keeps the engine error on the row it came from", async () => {
    compareAgainstBuild.mockRejectedValue(new Error("base type unknown"));
    useBuildDiffs.getState().toggle("text", "a");
    await vi.waitFor(() =>
      expect(useBuildDiffs.getState().diffs.a?.error).toBe("base type unknown"),
    );
    expect(useBuildDiffs.getState().diffs.a?.result).toBeUndefined();
  });
});

describe("compare every row", () => {
  it("compares the whole set in one batch and fills each row in as it lands", async () => {
    compareAllAgainstBuild.mockImplementation(async (texts, onRow) => {
      texts.forEach((_, index) => onRow(index, { diff: DIFF }));
    });
    useBuildDiffs.getState().compareAll([
      { id: "a", itemText: "first" },
      { id: "b", itemText: "second" },
    ]);
    await vi.waitFor(() => expect(useBuildDiffs.getState().diffs.b?.result).toEqual(DIFF));
    expect(compareAllAgainstBuild).toHaveBeenCalledTimes(1);
    expect(compareAllAgainstBuild.mock.calls[0]?.[0]).toEqual(["first", "second"]);
    expect(useBuildDiffs.getState().diffs.a?.result).toEqual(DIFF);
    // One batch, so the single-row path is not used at all.
    expect(compareAgainstBuild).not.toHaveBeenCalled();
  });

  it("leaves an already measured row out of the batch", async () => {
    useBuildDiffs.setState({ diffs: { a: { result: DIFF } } });
    compareAllAgainstBuild.mockImplementation(async (texts, onRow) => {
      texts.forEach((_, index) => onRow(index, { diff: DIFF }));
    });
    useBuildDiffs.getState().compareAll([
      { id: "a", itemText: "first" },
      { id: "b", itemText: "second" },
    ]);
    await vi.waitFor(() => expect(useBuildDiffs.getState().diffs.b?.result).toEqual(DIFF));
    expect(compareAllAgainstBuild.mock.calls[0]?.[0]).toEqual(["second"]);
  });

  it("does not compare a row twice", () => {
    compareAllAgainstBuild.mockReturnValue(new Promise(() => {}));
    useBuildDiffs.getState().compareAll([{ id: "a", itemText: "first" }]);
    useBuildDiffs.getState().compareAll([{ id: "a", itemText: "first" }]);
    expect(compareAllAgainstBuild).toHaveBeenCalledTimes(1);
  });

  it("keeps the error on the row the batch reported it for", async () => {
    compareAllAgainstBuild.mockImplementation(async (_, onRow) => {
      onRow(0, { error: "not a ring" });
      onRow(1, { diff: DIFF });
    });
    useBuildDiffs.getState().compareAll([
      { id: "a", itemText: "bad" },
      { id: "b", itemText: "good" },
    ]);
    await vi.waitFor(() => expect(useBuildDiffs.getState().diffs.b?.result).toEqual(DIFF));
    expect(useBuildDiffs.getState().diffs.a?.error).toBe("not a ring");
    expect(useBuildDiffs.getState().diffs.a?.result).toBeUndefined();
  });

  it("leaves an unfinished row retryable when the batch dies", async () => {
    compareAllAgainstBuild.mockImplementation(async (_, onRow) => {
      onRow(0, { diff: DIFF });
      throw new Error("engine thread is gone");
    });
    useBuildDiffs.getState().compareAll([
      { id: "a", itemText: "first" },
      { id: "b", itemText: "second" },
    ]);
    await vi.waitFor(() => expect(useBuildDiffs.getState().diffs.a?.result).toEqual(DIFF));
    // `b` was never reported: it goes back to "not measured" so the header button retries it.
    await vi.waitFor(() => expect(useBuildDiffs.getState().diffs.b).toEqual({}));
  });
});

describe("a failed row", () => {
  it("is compared again, so the header button can retry it", async () => {
    compareAllAgainstBuild.mockImplementationOnce(async (_, onRow) => {
      onRow(0, { error: "engine is busy" });
    });
    useBuildDiffs.getState().compareAll([{ id: "a", itemText: "first" }]);
    await vi.waitFor(() => expect(useBuildDiffs.getState().diffs.a?.error).toBe("engine is busy"));
    compareAllAgainstBuild.mockImplementationOnce(async (_, onRow) => {
      onRow(0, { diff: DIFF });
    });
    useBuildDiffs.getState().compareAll([{ id: "a", itemText: "first" }]);
    await vi.waitFor(() => expect(useBuildDiffs.getState().diffs.a?.result).toEqual(DIFF));
    expect(compareAllAgainstBuild).toHaveBeenCalledTimes(2);
  });
});
