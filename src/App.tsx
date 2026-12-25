import { useEffect, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { invoke } from "@tauri-apps/api/core";
import { PriceCheckScreen } from "./features/price-check/PriceCheckScreen";
import { PlannerScreen } from "./features/planner/PlannerScreen";
import { EconomyScreen } from "./features/economy/EconomyScreen";
import { FlipsScreen } from "./features/economy/FlipsScreen";
import { RunAlerts } from "./components/RunAlerts";
import { LeaguePicker } from "./components/LeaguePicker";
import { Rail } from "./components/Rail";
import { Shortcuts } from "./components/Shortcuts";
import { CraftScreen } from "./features/craft/CraftScreen";
import { HistoryScreen } from "./features/history/HistoryScreen";
import { SessionScreen } from "./features/session/SessionScreen";
import { WaystoneScreen } from "./features/waystone/WaystoneScreen";
import { SettingsScreen } from "./features/settings/SettingsScreen";
import { usePriceCheck } from "./store/pricecheck";
import { usePlannerItem } from "./store/planner";
import { useSettings } from "./store/settings";
import { useSession, type Line } from "./store/session";

import { isTauri } from "./lib/env";
import { TITLES, railOrder, type Screen } from "./lib/rail";
import { showHotkey } from "./lib/hotkey";
import { PRICE_FOCUS, PRICE_RUN, chord, isTyping } from "./lib/keys";
import { useRailKeys } from "./hooks/useRailKeys";

/** One window, a fixed rail, a scrolling panel: the rail is always visible, so no hub. */
export function App() {
  const fail = usePriceCheck((s) => s.fail);
  const setPlannerItem = usePlannerItem((s) => s.setText);
  const hotkey = useSettings((s) => s.hotkey);
  const setHotkey = useSettings((s) => s.setHotkey);
  const feedSession = useSession((s) => s.feed);
  const [screen, setScreen] = useState<Screen>("price");
  const savedRail = useSettings((state) => state.rail);
  const setRail = useSettings((state) => state.setRail);
  const rail = railOrder(savedRail);
  const [sheet, setSheet] = useState(false);
  // Number keys follow the rail as drawn, then settings at its foot.
  const screens: Screen[] = [...rail, "settings"];

  useRailKeys({ order: screens, screen, setScreen, sheet, setSheet });

  // Window-scoped, so nothing leaks to another app. A bare key is text in a field, `ctrl+enter`
  // is the one that means "submit it".
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const pressed = chord(event);
      if (sheet) return;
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
      <Rail
        rail={rail}
        screen={screen}
        onPick={setScreen}
        onOrder={setRail}
        settings
        head={<LeaguePicker />}
      />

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
        {sheet && <Shortcuts screens={screens.length} price onClose={() => setSheet(false)} />}

        {screen === "price" && <PriceCheckScreen />}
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
