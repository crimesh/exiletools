import { DIFF_STATS, summaryDiff } from "../../lib/compare";
import { convertedPrice, type MarketData } from "../../lib/market";
import { unitPrice } from "../../lib/trade";
import type { Listing } from "../../../src/core/trade";
import type { RowDiff } from "../../store/diffs";

/** The chosen stat's change, or the summary stat when none is chosen. */
export function DeltaCell({
  diff,
  byDelta,
}: {
  diff: RowDiff | undefined;
  byDelta: string | undefined;
}) {
  if (diff?.pending === true) return <span className="dim">…</span>;
  if (diff?.error !== undefined)
    return (
      <span className="down" title={diff.error}>
        error
      </span>
    );
  const rows = diff?.result?.diffs ?? [];
  if (diff?.result === undefined) return <span className="dim">-</span>;
  if (rows.length === 0) return <span className="dim">no change</span>;
  const row = byDelta === undefined ? summaryDiff(rows) : rows.find((r) => r.key === byDelta);
  if (row === undefined) return <span className="dim">-</span>;
  const short = DIFF_STATS.find(([key]) => key === row.key)?.[2] ?? row.label;
  return (
    <span className={row.delta > 0 ? "up" : "down"}>
      {row.delta > 0 ? "+" : ""}
      {Math.round(row.delta).toLocaleString()} <span className="dim">{short}</span>
    </span>
  );
}

export function shortName(key: string): string {
  return DIFF_STATS.find(([k]) => k === key)?.[2] ?? "change";
}

/** Compare all and the stat to order by, above the rows on both screens. */
export function DiffControls({
  listings,
  measured,
  byDelta,
  onCompareAll,
  onByDelta,
  build,
  compareKey,
}: {
  listings: readonly { id: string; itemText: string }[];
  measured: number;
  /** Absent orders by price. */
  byDelta?: string | undefined;
  onCompareAll: () => void;
  onByDelta: (key: string | undefined) => void;
  /** The saved build the diffs are measured against, absent when none is loaded. */
  build: string | undefined;
  /** The key that also triggers it, where the screen binds one. */
  compareKey?: string | undefined;
}) {
  return (
    <>
      {/* Shown with results, not only after a compare: picking a stat compares every row,
        the only way the numbers to sort on can exist. */}
      {listings.length > 0 && (
        <select
          value={byDelta ?? ""}
          onChange={(event) => {
            const key = event.target.value || undefined;
            onByDelta(key);
            if (key !== undefined && measured === 0) onCompareAll();
          }}
          title="order the rows by what the item does to the build"
        >
          <option value="">Cost</option>
          {DIFF_STATS.map(([key, label]) => (
            <option key={key} value={key}>
              {label}
            </option>
          ))}
        </select>
      )}
      <button
        className="linklike"
        disabled={measured === listings.length}
        onClick={onCompareAll}
        {...(compareKey === undefined ? {} : { title: compareKey })}
      >
        {measured === 0 ? "compare all" : `${measured} of ${listings.length} compared`}
      </button>
      {/* Without this the column comes and goes, which reads as a bug. The diff needs a
        saved build loaded first. */}
      <span className="hint build-label" title="what the diffs are measured against">
        {build === undefined ? "no build loaded" : `vs ${build}`}
      </span>
    </>
  );
}

/** The per unit price to compare, and the same figure in the anchor currency when priced. */
export function listingPrice(listing: Listing, market: MarketData | undefined) {
  const unit = unitPrice(listing);
  const converted =
    market === undefined || listing.price === undefined
      ? undefined
      : convertedPrice(market, listing.price);
  return { unit, converted };
}
