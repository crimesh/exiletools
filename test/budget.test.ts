import { describe, expect, it } from "vite-plus/test";
import { tightest, wait } from "../src/components/Budget";
import type { WindowState } from "../src/core/trade";

const window = (count: number, seconds: number, left: number, resetMs = 0): WindowState => ({
  limit: { count, seconds },
  left,
  resetMs,
});

describe("tightest", () => {
  it("picks the window with the fewest slots, not the longest one", () => {
    const windows = [window(5, 10, 5), window(15, 60, 2), window(600, 21600, 591)];
    expect(tightest(windows)?.limit.seconds).toBe(60);
  });

  it("breaks a tie on the shorter window, the one that recovers first", () => {
    expect(tightest([window(600, 21600, 3), window(5, 10, 3)])?.limit.seconds).toBe(10);
  });

  it("has nothing to show without windows", () => {
    expect(tightest([])).toBeUndefined();
  });
});

describe("wait", () => {
  it("reads in seconds, minutes and hours", () => {
    expect(wait(0)).toBe("now");
    expect(wait(1)).toBe("1s");
    expect(wait(90_000)).toBe("2m");
    expect(wait(7_200_000)).toBe("2h");
  });
});
