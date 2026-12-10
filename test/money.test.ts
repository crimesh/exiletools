import { describe, expect, it } from "vite-plus/test";
import { money } from "../src/features/economy/display";

// A real snapshot's rate: divine orb cost 465 exalted.
const DIVINE = 465;

describe("money", () => {
  it("keeps exalt below the threshold, where a player would still say ex", () => {
    expect(money(120, "exalted", DIVINE)).toEqual({ text: "120", unit: "exalted" });
    // 1.2 divine is the switch, so just under it is still exalt.
    expect(money(557, "exalted", DIVINE)).toEqual({ text: "557", unit: "exalted" });
  });

  it("switches to divine at 1.2, the same point poe2scout does", () => {
    expect(money(558, "exalted", DIVINE)).toEqual({ text: "1.2", unit: "div" });
    expect(money(4650, "exalted", DIVINE)).toEqual({ text: "10.0", unit: "div" });
  });

  it("reads the divine orb itself as exactly 1 div", () => {
    expect(money(DIVINE, "exalted", DIVINE)).toEqual({ text: "1.0", unit: "div" });
  });

  it("falls back to exalt when the snapshot has no divine rate", () => {
    // An honest answer beats a division by nothing.
    expect(money(4650, "exalted", undefined)).toEqual({ text: "4,650", unit: "exalted" });
    expect(money(4650, "exalted", 0)).toEqual({ text: "4,650", unit: "exalted" });
  });
});

describe("money with a pinned unit", () => {
  it("keeps a low value in divine when the axis above it is divine", () => {
    // The bug: 1.8 div printed above 4,663 ex because each tick picked its own unit.
    expect(money(836, "exalted", DIVINE, "div")).toEqual({ text: "1.8", unit: "div" });
    expect(money(30, "exalted", DIVINE, "div")).toEqual({ text: "0.0645", unit: "div" });
  });

  it("keeps everything in the base unit when asked", () => {
    expect(money(4650, "exalted", DIVINE, "base")).toEqual({ text: "4,650", unit: "exalted" });
  });

  it("cannot divide when there is no rate, so the pin is ignored", () => {
    expect(money(4650, "exalted", undefined, "div")).toEqual({ text: "4,650", unit: "exalted" });
  });
});
