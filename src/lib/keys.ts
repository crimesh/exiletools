/**
 * In-window shortcuts. Window-scoped only: an OS-level key would be taken from the game and from
 * every other app, so nothing here is registered globally. Nothing fires while a field has focus
 * except `ctrl+enter`, which gets its meaning from the field.
 */

/** The physical key, for a chord with a modifier: `key` is whatever the layout makes of the press
 *  (`alt+1` is `¡` on a mac), a control character for some ctrl pairs. `code` is the keycap. */
function physical(code: string | undefined): string | undefined {
  if (code === undefined) return undefined;
  const digit = /^Digit([0-9])$/.exec(code);
  if (digit !== null) return digit[1];
  const letter = /^Key([A-Z])$/.exec(code);
  return letter?.[1]?.toLowerCase();
}

/** A press, in the spelling the table below is written in: `ctrl+1`, `ctrl+tab`, `/`, `?`. */
export function chord(event: {
  key: string;
  code?: string | undefined;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
}): string {
  const modified = event.ctrlKey || event.metaKey || event.altKey;
  const key = (modified ? physical(event.code) : undefined) ?? event.key.toLowerCase();
  // Shift is already inside `key` for punctuation (`?` is shift+/), so keeping it would spell one
  // key two ways. Letters, digits and named keys do need it (`ctrl+shift+d`).
  const named = key.length > 1 || /^[a-z0-9]$/.test(key);
  const parts: string[] = [];
  if (event.altKey) parts.push("alt");
  // Cmd is the mac spelling of ctrl here: one window, nothing else to conflict with.
  if (event.ctrlKey || event.metaKey) parts.push("ctrl");
  if (event.shiftKey && named) parts.push("shift");
  return [...parts, key].join("+");
}

/** A rail position as the chord that reaches it, so dragging the rail moves the key with it. */
export function screenChord(index: number): string {
  return `ctrl+${index + 1}`;
}

/** The screen the next key moves to. `ctrl`, because Windows and mac both keep `alt+tab`, so
 *  every modified key here is `ctrl` and this one keeps its tab. */
export const NEXT_SCREEN = "ctrl+tab";

/** The keys arrive in this window, the box they act on lives on a screen, so it is told by event
 *  rather than a store: one press, not state anything else reads. */
export const PRICE_RUN = "exiletools:price-run";
export const PRICE_FOCUS = "exiletools:price-focus";

const FIELDS = new Set(["INPUT", "TEXTAREA", "SELECT"]);

/** A field has the focus, so a bare key is text the user is typing. */
export function isTyping(target: EventTarget | null): boolean {
  const field = target as { tagName?: string; isContentEditable?: boolean } | null;
  if (field === null || typeof field !== "object") return false;
  return field.isContentEditable === true || FIELDS.has(field.tagName ?? "");
}

/** The screen `NEXT_SCREEN` moves to. `order` is the rail plus settings, wrapping at the end. */
export function nextScreen<T>(order: readonly T[], current: T): T {
  const at = order.indexOf(current);
  // A screen the rail does not list must not jump to the first entry.
  if (at < 0) return current;
  return order[(at + 1) % order.length] ?? current;
}

/** What the cheat sheet prints, built from the same numbers the handler matches, so it cannot
 *  drift. `screens` is how many the rail has; `price` is whether the host has the price check,
 *  whose two keys mean nothing without it. */
export function shortcutSheet(
  screens: number,
  price = true,
): ReadonlyArray<{ keys: string; action: string }> {
  return [
    { keys: `ctrl+1 … ctrl+${screens}`, action: "rail screen" },
    { keys: NEXT_SCREEN, action: "next screen" },
    ...(price
      ? [
          { keys: "ctrl+enter", action: "price pasted item" },
          { keys: "/", action: "paste box" },
        ]
      : []),
    { keys: "?", action: "keys" },
    { keys: "escape", action: "close" },
  ];
}
