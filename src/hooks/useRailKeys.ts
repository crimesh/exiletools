import { useEffect } from "react";
import { NEXT_SCREEN, chord, isTyping, nextScreen, screenChord } from "../lib/keys";

/** The keys every host has: `?` and escape for the sheet, ctrl+tab and ctrl+N for the rail. The
 *  rail is drawn in order, so dragging a screen takes its number with it. A key that means
 *  something only on one screen stays with that screen. */
export function useRailKeys<T>({
  order,
  screen,
  setScreen,
  sheet,
  setSheet,
}: {
  /** The rail as drawn, which is also the order `ctrl+N` counts in. */
  order: readonly T[];
  screen: T;
  setScreen: (screen: T) => void;
  sheet: boolean;
  setSheet: (sheet: boolean) => void;
}): void {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const pressed = chord(event);
      if (pressed === "?" && !isTyping(event.target)) {
        event.preventDefault();
        setSheet(!sheet);
        return;
      }
      if (sheet) {
        if (pressed === "escape") setSheet(false);
        return;
      }
      if (isTyping(event.target)) return;
      if (pressed === NEXT_SCREEN) {
        event.preventDefault();
        setScreen(nextScreen(order, screen));
        return;
      }
      const at = order.findIndex((_, index) => screenChord(index) === pressed);
      const target = at >= 0 ? order[at] : undefined;
      if (target !== undefined) {
        event.preventDefault();
        setScreen(target);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // No dep list: a stale copy would send a key to a screen it has left.
  });
}
