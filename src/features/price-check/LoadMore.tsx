import { useState } from "react";
import { useBudget, wait } from "../../components/Budget";
import { moreListings } from "../../lib/trade";
import { usePriceCheck } from "../../store/pricecheck";

/** The next page of the same search, appended. The spread and the row count follow it. */
export function LoadMore() {
  const listings = usePriceCheck((s) => s.listings);
  const ids = usePriceCheck((s) => s.ids);
  const queryId = usePriceCheck((s) => s.queryId);
  const more = usePriceCheck((s) => s.more);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | undefined>(undefined);
  // A page is a fetch, so the fetch policy decides. Waiting in `acquire` would hold a click
  // for up to the whole window. Saying how long is the same wait, without a dead button.
  const budget = useBudget().fetch;
  const left = ids.length - listings.length;
  if (queryId === undefined || left <= 0) return null;
  if (budget !== undefined && budget.left === 0) {
    return (
      <div className="load-more">
        <span className="hint">fetch limit reached · next slot in {wait(budget.resetMs)}</span>
      </div>
    );
  }
  return (
    <div className="load-more">
      <button
        disabled={pending}
        onClick={() => {
          setPending(true);
          setError(undefined);
          void moreListings(ids, queryId, listings.length)
            .then(more)
            .catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)))
            .finally(() => setPending(false));
        }}
      >
        {pending ? "loading…" : `load more · ${listings.length} of ${ids.length}`}
      </button>
      {error !== undefined && <span className="error">{error}</span>}
    </div>
  );
}
