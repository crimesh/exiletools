import { useMemo } from "react";
import type { Listing } from "../../../src/core/trade";
import { priceSpread, shortAmount } from "../../lib/trade";

/** The median of the fetched page, with the 10th-90th band beside it. */
export function Spread({ listings }: { listings: readonly Listing[] }) {
  const spread = useMemo(() => priceSpread(listings), [listings]);
  if (spread === undefined) return null;
  return (
    <span
      className="spread"
      title={`${spread.count} priced listings · p10 ${spread.p10}, p90 ${spread.p90}`}
    >
      {spread.mixed && <span className="warn">mixed · </span>}
      <strong>{shortAmount(spread.median)}</strong> {spread.currency}
      {/* Every listing at the same ask leaves no band to show. */}
      {spread.p10 !== spread.p90 && (
        <span className="dim">
          {" "}
          ({shortAmount(spread.p10)}–{shortAmount(spread.p90)})
        </span>
      )}
    </span>
  );
}
