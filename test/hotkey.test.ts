import { describe, expect, it } from "vite-plus/test";
import { accelerator, isModifierOnly, keyName, showHotkey } from "../src/lib/hotkey";

describe("keyName", () => {
  it("names the keys the shortcut registry knows", () => {
    expect(keyName("KeyD")).toBe("D");
    expect(keyName("Digit1")).toBe("1");
    expect(keyName("F8")).toBe("F8");
    expect(keyName("Numpad3")).toBe("num3");
    expect(keyName("Space")).toBeUndefined();
    expect(keyName("KeyDD")).toBeUndefined();
  });
});

describe("accelerator", () => {
  it("folds meta and ctrl into the portable modifier", () => {
    const base = { metaKey: false, ctrlKey: false, altKey: false, shiftKey: false };
    expect(accelerator({ ...base, code: "KeyD", metaKey: true })).toBe("CmdOrCtrl+D");
    expect(accelerator({ ...base, code: "KeyD", ctrlKey: true })).toBe("CmdOrCtrl+D");
    expect(accelerator({ ...base, code: "KeyK", ctrlKey: true, shiftKey: true })).toBe(
      "CmdOrCtrl+Shift+K",
    );
    expect(accelerator({ ...base, code: "F8", altKey: true })).toBe("Alt+F8");
  });

  it("refuses a key it cannot name", () => {
    const base = { metaKey: true, ctrlKey: false, altKey: false, shiftKey: false };
    expect(accelerator({ ...base, code: "Space" })).toBeUndefined();
  });

  it("knows a modifier press from a real key", () => {
    expect(isModifierOnly({ code: "MetaLeft" })).toBe(true);
    expect(isModifierOnly({ code: "ShiftRight" })).toBe(true);
    expect(isModifierOnly({ code: "KeyA" })).toBe(false);
  });
});

describe("showHotkey", () => {
  it("spells the combo the way the platform does", () => {
    expect(showHotkey("CmdOrCtrl+D", true)).toBe("⌘D");
    expect(showHotkey("CmdOrCtrl+Shift+D", true)).toBe("⌘⇧D");
    expect(showHotkey("CmdOrCtrl+Shift+D", false)).toBe("ctrl+shift+D");
    expect(showHotkey("F8", true)).toBe("F8");
  });
});
