import { useEffect, useState } from "react";
import { useSettings } from "../store/settings";
import { keptLeague } from "../lib/league";
import { isTauri } from "../lib/env";
import { webLeagues } from "../lib/market";

/** Fetched once: leagues change a few times a year. The first entry is the current challenge
 *  league. `keptLeague` covers the case that breaks searches, a saved league the server dropped. */
export function useLeagues(): string[] {
  const [leagues, setLeagues] = useState<string[]>([]);

  useEffect(() => {
    let cancelled = false;
    // A browser cannot reach GGG, so it reads the leagues off the exchange snapshot instead.
    const load = isTauri
      ? import("../lib/trade").then((module) => module.client.leagues())
      : webLeagues();
    void load
      .then((ids) => {
        if (cancelled) return;
        setLeagues(ids);
        const { league } = useSettings.getState();
        const keep = keptLeague(ids, league);
        if (keep !== undefined && keep !== league) useSettings.getState().setLeague(keep);
      })
      .catch(() => {
        /* offline: nothing to pick, the caller explains */
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return leagues;
}
