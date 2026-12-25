import { describe, expect, it } from "vite-plus/test";
import {
  NEXT_SCREEN,
  chord,
  isTyping,
  nextScreen,
  screenChord,
  shortcutSheet,
} from "../src/lib/keys";

const press = (key: string, mods: Partial<Record<string, boolean>> = {}, code?: string) => ({
  key,
  code,
  ctrlKey: false,
  metaKey: false,
  altKey: false,
  shiftKey: false,
  ...mods,
});

describe("chord", () => {
  it("spells a modifier and a key the way the table matches", () => {
    expect(chord(press("1", { altKey: true }, "Digit1"))).toBe("alt+1");
    expect(chord(press("Enter", { altKey: true }, "Enter"))).toBe("alt+enter");
    expect(chord(press("Tab", { ctrlKey: true }, "Tab"))).toBe(NEXT_SCREEN);
  });

  it("reads the physical key, because a layout can make a different character", () => {
    // Alt+1 on a mac layout is `¡`, and some ctrl pairs arrive as a control character.
    expect(chord(press("¡", { altKey: true }, "Digit1"))).toBe("alt+1");
    expect(chord(press("\u0001", { ctrlKey: true }, "KeyA"))).toBe("ctrl+a");
  });

  it("folds meta into ctrl, so one stored key works on both platforms", () => {
    expect(chord(press("3", { metaKey: true }, "Digit3"))).toBe("ctrl+3");
  });

  it("does not spell shift twice for punctuation", () => {
    // `?` is already shift+/ on most layouts.
    expect(chord(press("?", { shiftKey: true }))).toBe("?");
    expect(chord(press("/", {}))).toBe("/");
    expect(chord(press("A", { shiftKey: true }))).toBe("shift+a");
  });

  it("keeps every modifier in the order the table is written", () => {
    expect(chord(press("D", { ctrlKey: true, altKey: true, shiftKey: true }, "KeyD"))).toBe(
      "alt+ctrl+shift+d",
    );
  });
});

describe("isTyping", () => {
  it("treats a field and an editable element as text", () => {
    expect(isTyping({ tagName: "INPUT" } as unknown as EventTarget)).toBe(true);
    expect(isTyping({ tagName: "TEXTAREA" } as unknown as EventTarget)).toBe(true);
    expect(isTyping({ tagName: "SELECT" } as unknown as EventTarget)).toBe(true);
    expect(isTyping({ isContentEditable: true } as unknown as EventTarget)).toBe(true);
  });

  it("does not treat the body or nothing as a field", () => {
    expect(isTyping({ tagName: "BODY" } as unknown as EventTarget)).toBe(false);
    expect(isTyping(null)).toBe(false);
  });
});

describe("screen keys", () => {
  it("numbers the rail from one", () => {
    expect(screenChord(0)).toBe("ctrl+1");
    expect(screenChord(8)).toBe("ctrl+9");
  });

  it("wraps at the end", () => {
    const order = ["price", "waystone", "settings"] as const;
    expect(nextScreen(order, "price")).toBe("waystone");
    expect(nextScreen(order, "settings")).toBe("price");
  });

  it("stays put for a screen it cannot find", () => {
    expect(nextScreen(["a", "b"], "c")).toBe("c");
  });
});

describe("shortcutSheet", () => {
  it("names the same range the handler answers", () => {
    expect(shortcutSheet(8)[0]).toEqual({ keys: "ctrl+1 … ctrl+8", action: "rail screen" });
  });

  it("puts the bare keys in the order the user tries them", () => {
    expect(shortcutSheet(8).map((row) => row.keys)).toEqual([
      "ctrl+1 … ctrl+8",
      NEXT_SCREEN,
      "ctrl+enter",
      "/",
      "?",
      "escape",
    ]);
  });

  it("drops the price keys on a host without a price check", () => {
    expect(shortcutSheet(5, false).map((row) => row.keys)).toEqual([
      "ctrl+1 … ctrl+5",
      NEXT_SCREEN,
      "?",
      "escape",
    ]);
  });
});
