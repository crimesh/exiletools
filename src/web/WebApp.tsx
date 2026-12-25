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
  const [screen, setScreen] = useState<Screen>("planner");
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
            href="https://github.com/crimesh/exiletools/releases"
            target="_blank"
            rel="noreferrer"
          >
            get the desktop app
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
