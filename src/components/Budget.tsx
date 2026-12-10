import { useEffect, useState } from "react";
import type { WindowState } from "../../src/core/trade";
import { client } from "../lib/trade";

/** Time until a slot frees, rounded to s, m or h. */
export function wait(ms: number): string {
  if (ms <= 0) return "now";
  if (ms < 60_000) return `${Math.ceil(ms / 1000)}s`;
  if (ms < 3_600_000) return `${Math.ceil(ms / 60_000)}m`;
  return `${Math.ceil(ms / 3_600_000)}h`;
}

function longest(window: string): string {
  const seconds = Number(window);
  if (seconds < 3600) return `${seconds}s`;
  return `${seconds / 3600}h`;
}

/** The window that stops the next search: fewest slots left wins, then the shorter limit.
 *  The 6h budget is never the one a burst hits. */
export function tightest(windows: readonly WindowState[]): WindowState | undefined {
  return windows.reduce<WindowState | undefined>(
    (a, b) =>
      a === undefined || b.left < a.left || (b.left === a.left && b.limit.seconds < a.limit.seconds)
        ? b
        : a,
    undefined,
  );
}

/** Re-reads the limiter each second so the counts follow the searches. */
export function useBudget(): { search: WindowState | undefined; fetch: WindowState | undefined } {
  const [state, setState] = useState(() => client.budget());
  useEffect(() => {
    const id = setInterval(() => {
      // The counts are shared between windows, so ask before reading them.
      void client.syncBudget();
      const next = client.budget();
      // A fresh object every second would re-render for nothing.
      setState((previous) => (JSON.stringify(previous) === JSON.stringify(next) ? previous : next));
    }, 1000);
    return () => clearInterval(id);
  }, []);
  return { search: tightest(state.search), fetch: tightest(state.fetch) };
}

/** One policy: slots left, and when the next frees up. */
function Window({ label, state }: { label: string; state: WindowState | undefined }) {
  if (state === undefined) return null;
  const short = state.left === 0;
  return (
    <span
      className={short ? "budget short" : "budget"}
      title={`${label}: ${state.limit.count} per ${longest(String(state.limit.seconds))} from this ip`}
    >
      {label} {state.left}/{state.limit.count}
      {state.resetMs > 0 && <span className="dim"> · {wait(state.resetMs)}</span>}
    </span>
  );
}

export function Budget() {
  const { search, fetch } = useBudget();
  if (search === undefined && fetch === undefined) return null;
  return (
    <div className="budget-row">
      <Window label="search" state={search} />
      <Window label="fetch" state={fetch} />
    </div>
  );
}
