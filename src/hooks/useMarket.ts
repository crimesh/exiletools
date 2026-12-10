import { useEffect, useState } from "react";
import {
  forgetMarket,
  loadMarket,
  refreshMarket,
  settledMarket,
  type MarketData,
} from "../lib/market";
import { useSettings } from "../store/settings";

/** Prices for the selected league, shared by every screen that shows one. */
export function useMarket(): {
  league: string | undefined;
  data: MarketData | undefined;
  error: string | undefined;
  retry: () => void;
  refresh: () => void;
} {
  const league = useSettings((state) => state.league);
  const [data, setData] = useState<MarketData | undefined>(
    league === undefined ? undefined : settledMarket(league),
  );
  const [error, setError] = useState<string | undefined>();
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    setError(undefined);
    if (league === undefined) {
      setData(undefined);
      return;
    }
    const ready = settledMarket(league);
    if (ready !== undefined) {
      setData(ready);
      return;
    }
    let live = true;
    setData(undefined);
    loadMarket(league).then(
      (value) => {
        if (live) setData(value);
      },
      (reason: unknown) => {
        if (live) setError(reason instanceof Error ? reason.message : String(reason));
      },
    );
    return () => {
      live = false;
    };
  }, [league, attempt]);

  return {
    league,
    data,
    error,
    retry: () => {
      if (league !== undefined) forgetMarket(league);
      setAttempt((count) => count + 1);
    },
    /** Re-read the local snapshot, asking for a new one first. */
    refresh: () => {
      if (league === undefined) return;
      setError(undefined);
      refreshMarket(league).then(setData, (reason: unknown) =>
        setError(reason instanceof Error ? reason.message : String(reason)),
      );
    },
  };
}
