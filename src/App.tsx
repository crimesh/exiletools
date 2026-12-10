import { useEffect, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { invoke } from "@tauri-apps/api/core";
import { PriceCheckScreen } from "./features/price-check/PriceCheckScreen";
import { PlannerScreen } from "./features/planner/PlannerScreen";
import { EconomyScreen } from "./features/economy/EconomyScreen";
import { FlipsScreen } from "./features/economy/FlipsScreen";
import { RunAlerts } from "./components/RunAlerts";
import { Shortcuts } from "./components/Shortcuts";
import { CraftScreen } from "./features/craft/CraftScreen";
import { HistoryScreen } from "./features/history/HistoryScreen";
import { SessionScreen } from "./features/session/SessionScreen";
import { WaystoneScreen } from "./features/waystone/WaystoneScreen";
import { SettingsScreen } from "./features/settings/SettingsScreen";
import { usePriceCheck } from "./store/pricecheck";
import { usePlannerItem } from "./store/planner";
import { useLeagues } from "./hooks/useLeagues";
import { useSettings } from "./store/settings";
import { useSession, type Line } from "./store/session";

import { isTauri } from "./lib/env";
import { moveItem, railOrder, type RailId } from "./lib/rail";
import { showHotkey } from "./lib/hotkey";
import {
  NEXT_SCREEN,
  PRICE_FOCUS,
  PRICE_RUN,
  chord,
  isTyping,
  nextScreen,
  screenChord,
} from "./lib/keys";

export type Screen =
  | "price"
  | "waystone"
  | "planner"
  | "economy"
  | "flips"
  | "craft"
  | "history"
  | "session"
  | "settings";

/** Inline strokes, not a font: a glyph would take whatever weight the system picks. */
const ICONS: Record<Screen, string> = {
  price: "M11 4.5a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13ZM15.8 15.8 20.5 20.5",
  planner: "M12 2.5 4 7v10l8 5 8-5V7l-8-4.5ZM4.4 7.2 12 11.5l7.6-4.3M12 11.5V21.5",
  economy: "M4 20v-6M9.3 20V8M14.6 20v-8M20 20V4",
  flips: "M4 8h13.5L14 4.5M20 16H6.5L10 19.5",
  // A mallet at an angle: reads as craft, shares no shape with the others.
  craft: "M4.6 9.6 9.6 4.6l4.4 4.4-5 5zM12 12.2 19.8 20",
  waystone: "M12 2.8 20 7.5v9L12 21.2 4 16.5v-9zM12 7.5v9M8 10l8 4M16 10l-8 4",
  history: "M12 4.5a7.5 7.5 0 1 0 0 15 7.5 7.5 0 0 0 0-15ZM12 8v4.4l3.4 2.1",
  // A run of beats, tallest last: the shape the session screen draws.
  session: "M3.5 17.5h3v-6h-3zM10.3 17.5h3v-11h-3zM17.1 17.5h3v-4h-3z",
  settings:
    "M4 7.5h9M17.5 7.5H20M4 16.5h4M12.5 16.5H20M15 5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5ZM9.5 14a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5Z",
};

const LABELS: Record<RailId, string> = {
  price: "price check",
  waystone: "waystone",
  planner: "planner",
  economy: "economy",
  flips: "flips",
  craft: "craft",
  history: "history",
  session: "session",
};

function Glyph({ id }: { id: Screen }) {
  return (
    <svg className="glyph" viewBox="0 0 24 24" aria-hidden>
      <path d={ICONS[id]} />
    </svg>
  );
}

const TITLES: Record<Screen, string> = {
  price: "price check",
  planner: "build planner",
  economy: "economy",
  flips: "currency flips",
  craft: "crafting cost",
  waystone: "waystone check",
  history: "history",
  session: "session",
  settings: "settings",
};

/** One window, a fixed rail, a scrolling panel: the rail is always visible, so no hub. */
export function App() {
  const fail = usePriceCheck((s) => s.fail);
  const setPlannerItem = usePlannerItem((s) => s.setText);
  const league = useSettings((state) => state.league);
  const setLeague = useSettings((state) => state.setLeague);
  const leagues = useLeagues();
  const hotkey = useSettings((s) => s.hotkey);
  const setHotkey = useSettings((s) => s.setHotkey);
  const feedSession = useSession((s) => s.feed);
  const [screen, setScreen] = useState<Screen>("price");
  const savedRail = useSettings((state) => state.rail);
  const setRail = useSettings((state) => state.setRail);
  const rail = railOrder(savedRail);
  // Dragged item and its landing target. Only the target shows a line.
  const [dragging, setDragging] = useState<RailId | undefined>();
  const [over, setOver] = useState<RailId | undefined>();
  const [sheet, setSheet] = useState(false);
  // Number keys follow the rail as drawn, then settings at its foot.
  const screens: Screen[] = [...rail, "settings"];

  // Window-scoped, so nothing leaks to another app. A bare key is text in a field, `ctrl+enter`
  // is the one that means "submit it".
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const pressed = chord(event);
      if (pressed === "?" && !isTyping(event.target)) {
        event.preventDefault();
        setSheet((open) => !open);
        return;
      }
      if (sheet) {
        if (pressed === "escape") setSheet(false);
        return;
      }
      // The one key that means something in a field: Enter there is a newline.
      if (pressed === "ctrl+enter" && screen === "price") {
        event.preventDefault();
        window.dispatchEvent(new Event(PRICE_RUN));
        return;
      }
      // Below is a jump or a bare key, both the field's when it has focus.
      if (isTyping(event.target)) return;
      if (pressed === "/") {
        event.preventDefault();
        setScreen("price");
        // The box only exists on that screen, so wait for the render: React commits a discrete
        // event's updates before a zero timer runs.
        setTimeout(() => window.dispatchEvent(new Event(PRICE_FOCUS)), 0);
        return;
      }
      if (pressed === NEXT_SCREEN) {
        event.preventDefault();
        setScreen(nextScreen(screens, screen));
        return;
      }
      const at = screens.findIndex((_, index) => screenChord(index) === pressed);
      if (at >= 0) {
        event.preventDefault();
        const target = screens[at];
        if (target !== undefined) setScreen(target);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // No dep list: a stale copy would send a key to a screen it has left.
  });

  // Rust owns the shortcut. A press means "price this", so it opens the results.
  useEffect(() => {
    if (!isTauri) return;
    const unlisten: Array<() => void> = [];
    // StrictMode runs this twice and `listen` resolves after the first cleanup, so without the
    // flag every log line arrives twice.
    let dropped = false;
    const keep = (fn: () => void) => (dropped ? fn() : unlisten.push(fn));
    void listen<string>("price-check", (event) => {
      usePriceCheck.getState().setText(event.payload);
      setPlannerItem(event.payload);
      setScreen("price");
    }).then(keep);
    // Rust owns the registration. A stored mirror can be a key never applied.
    void invoke<string>("price_hotkey")
      .then(setHotkey)
      .catch(() => {});
    void listen<Line>("game-log", (event) =>
      feedSession(event.payload.at, event.payload.event),
    ).then(keep);
    void listen<string>("price-check-error", (event) => fail(event.payload)).then(keep);
    void listen<string>("hotkey-error", (event) =>
      fail(`hotkey unavailable: ${event.payload}`),
    ).then(keep);
    return () => {
      dropped = true;
      unlisten.forEach((fn) => fn());
    };
  }, [fail, setPlannerItem, feedSession, setHotkey]);

  return (
    <div className="shell">
      <nav className="rail">
        <span className="brand">
          exile<span>tools</span>
        </span>
        {/* At the top, since a native select's popup only grows down: at the rail's foot it
            opened into the taskbar. */}
        <label className="league">
          <span className="label">league</span>
          <select
            value={league ?? ""}
            onChange={(event) => setLeague(event.target.value || undefined)}
          >
            {league === undefined && <option value="">-</option>}
            {leagues.map((id) => (
              <option key={id} value={id}>
                {id}
              </option>
            ))}
          </select>
        </label>
        {rail.map((id) => (
          <button
            key={id}
            className={[
              "rail-item",
              screen === id ? "on" : "",
              over === id && dragging !== undefined && dragging !== id ? "drop" : "",
              dragging === id ? "taking" : "",
            ]
              .filter(Boolean)
              .join(" ")}
            onClick={() => setScreen(id)}
            // Dragging one screen onto another reorders the rail, and the order is kept.
            draggable
            onDragStart={(event) => {
              setDragging(id);
              event.dataTransfer.effectAllowed = "move";
            }}
            onDragOver={(event) => {
              event.preventDefault();
              event.dataTransfer.dropEffect = "move";
              setOver(id);
            }}
            onDragLeave={() => setOver((current) => (current === id ? undefined : current))}
            onDrop={(event) => {
              event.preventDefault();
              if (dragging !== undefined) setRail(moveItem(rail, dragging, id));
              setDragging(undefined);
              setOver(undefined);
            }}
            onDragEnd={() => {
              setDragging(undefined);
              setOver(undefined);
            }}
          >
            <Glyph id={id} />
            {LABELS[id]}
          </button>
        ))}
        <div className="rail-foot">
          <button
            className={screen === "settings" ? "rail-item on" : "rail-item"}
            onClick={() => setScreen("settings")}
          >
            <Glyph id="settings" />
            settings
          </button>
        </div>
      </nav>

      <main className="main">
        <header className="main-head">
          <h1>{TITLES[screen]}</h1>
          {screen === "price" && (
            <span className="hint">copy an item in game, press {showHotkey(hotkey)}</span>
          )}
          <button className="linklike keys-hint" onClick={() => setSheet(true)} title="keys">
            ?
          </button>
        </header>
        {sheet && <Shortcuts screens={screens.length} onClose={() => setSheet(false)} />}

        {screen === "price" && <PriceCheckScreen onOpen={() => setScreen("price")} />}
        {screen === "waystone" && <WaystoneScreen />}
        {screen === "planner" && <PlannerScreen />}
        {screen === "economy" && <EconomyScreen />}
        {screen === "flips" && <FlipsScreen />}
        {screen === "craft" && <CraftScreen />}
        {screen === "history" && <HistoryScreen onOpen={() => setScreen("price")} />}
        {screen === "session" && <SessionScreen />}
        {screen === "settings" && <SettingsScreen />}
        {/* The main window owns the session store, so the alerts live here. */}
        <RunAlerts />
      </main>
    </div>
  );
}
