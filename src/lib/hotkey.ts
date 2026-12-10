/** Tauri spells the primary modifier `CmdOrCtrl`, so one stored key works on every platform. */
export const DEFAULT_HOTKEY = "CmdOrCtrl+D";

const MODIFIERS = new Set(["Meta", "Control", "Alt", "Shift"]);

/** A KeyboardEvent code to the name Tauri parses: `KeyD` -> `D`, `Digit1` -> `1`, `F5` -> `F5`. */
export function keyName(code: string): string | undefined {
  if (/^Key[A-Z]$/.test(code)) return code.slice(3);
  if (/^Digit\d$/.test(code)) return code.slice(5);
  if (/^F\d{1,2}$/.test(code)) return code;
  if (/^Numpad\d$/.test(code)) return `num${code.slice(6)}`;
  return undefined;
}

/** The accelerator for a press, or undefined for modifiers only or an unnamed key. ctrl and meta
 *  both become `CmdOrCtrl`, so a saved key is portable. */
export function accelerator(event: {
  code: string;
  metaKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
}): string | undefined {
  const key = keyName(event.code);
  if (key === undefined) return undefined;
  const parts: string[] = [];
  if (event.metaKey || event.ctrlKey) parts.push("CmdOrCtrl");
  if (event.altKey) parts.push("Alt");
  if (event.shiftKey) parts.push("Shift");
  return [...parts, key].join("+");
}

/** How a stored accelerator reads: `CmdOrCtrl+Shift+D` -> `⌘⇧D` on a mac, `ctrl+shift+D`. */
export function showHotkey(hotkey: string, mac = /Mac/.test(navigator.userAgent)): string {
  const names = hotkey.split("+");
  const key = names.pop() ?? "";
  const shown = names.map((name) => {
    if (name === "CmdOrCtrl") return mac ? "⌘" : "ctrl+";
    if (name === "Alt") return mac ? "⌥" : "alt+";
    if (name === "Shift") return mac ? "⇧" : "shift+";
    return name;
  });
  return shown.join("") + key;
}

export function isModifierOnly(event: { code: string }): boolean {
  // The side is a suffix: `MetaLeft`, `ShiftRight`.
  return MODIFIERS.has(event.code.replace(/(Left|Right)$/, ""));
}
