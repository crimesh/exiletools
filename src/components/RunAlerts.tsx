import { useEffect } from "react";
import { ALERTS, playAlert } from "../lib/alerts";
import { useSession } from "../store/session";
import { useSettings } from "../store/settings";

/** Plays the level-up and death alerts the log reports. Reads the session store, not the event:
 *  each alert remembers the stamp it played, so a redraw never replays a sound. */
export function RunAlerts(): null {
  useEffect(() => {
    // The tailer replays the session the app launched into: a stamp older than start is replay.
    const startedAt = Date.now();
    const played: Record<string, string> = {};
    return useSession.subscribe((state) => {
      const last = state.events.at(-1);
      if (last === undefined) return;
      if (new Date(last.at).getTime() < startedAt) return;
      for (const alert of ALERTS) {
        const kind = alert.id === "levelUp" ? "level-up" : "death";
        if (last.event.kind !== kind || played[alert.id] === last.at) continue;
        played[alert.id] = last.at;
        const settings = useSettings.getState();
        if (!settings[alert.id]) continue;
        const custom = alert.id === "levelUp" ? settings.levelUpSound : settings.deathSound;
        playAlert(alert.id, custom, settings.alertVolume);
      }
    });
  }, []);

  return null;
}
