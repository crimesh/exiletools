import { useState } from "react";
import { CraftScreen } from "../features/craft/CraftScreen";
import { EconomyScreen } from "../features/economy/EconomyScreen";
import { FlipsScreen } from "../features/economy/FlipsScreen";
import { PlannerScreen } from "../features/planner/PlannerScreen";
import { WaystoneScreen } from "../features/waystone/WaystoneScreen";
import { LeaguePicker } from "../components/LeaguePicker";
import { Rail } from "../components/Rail";
import { Shortcuts } from "../components/Shortcuts";
import { useRailKeys } from "../hooks/useRailKeys";
import { TITLES, railOrder, type Screen } from "../lib/rail";
import { useSettings } from "../store/settings";

/** The browser shell: the same rail, the same widgets and the same stores as the desktop one, minus
 *  the screens that need a native process. An order dragged here reads the same there. */
export function WebApp() {
  const savedRail = useSettings((state) => state.rail);
  const setRail = useSettings((state) => state.setRail);
  const rail = railOrder(savedRail, true);
  const [screen, setScreen] = useState<Screen>("economy");
  const [sheet, setSheet] = useState(false);

  useRailKeys({ order: rail, screen, setScreen, sheet, setSheet });

  return (
    <div className="shell">
      <Rail
        rail={rail}
        screen={screen}
        onPick={setScreen}
        onOrder={setRail}
        head={<LeaguePicker />}
        // The browser has no trade search or overlay, so the rail points at the app that does.
        foot={
          <a
            className="rail-link"
            href="https://github.com/crimesh/exiletools"
            target="_blank"
            rel="noreferrer"
            title="exiletools on GitHub"
            aria-label="exiletools on GitHub"
          >
            <svg viewBox="0 0 16 16" width="18" height="18" aria-hidden>
              <path
                fill="currentColor"
                d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82a7.6 7.6 0 0 1 2-.27c.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A7.995 7.995 0 0 0 16 8c0-4.42-3.58-8-8-8z"
              />
            </svg>
          </a>
        }
      />

      <main className="main">
        <header className="main-head">
          <h1>{TITLES[screen]}</h1>
          <button className="linklike keys-hint" onClick={() => setSheet(true)} title="keys">
            ?
          </button>
        </header>
        {sheet && <Shortcuts screens={rail.length} price={false} onClose={() => setSheet(false)} />}

        {screen === "planner" && <PlannerScreen />}
        {screen === "craft" && <CraftScreen />}
        {screen === "waystone" && <WaystoneScreen />}
        {screen === "economy" && <EconomyScreen />}
        {screen === "flips" && <FlipsScreen />}
      </main>
    </div>
  );
}
