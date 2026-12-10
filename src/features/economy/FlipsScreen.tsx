import { useState } from "react";
import { fmt, Icon, money, percent } from "./display";
import { useMarket } from "../../hooks/useMarket";
import { flipMatches, type FlipCard } from "../../lib/market";

type Sort = "profit" | "reliable" | "margin" | "size";

const SORTS: Array<{ id: Sort; label: string }> = [
  // What the trade still pays at both markets' average fill, times size. Best fills are one
  // print each: this is what an hour of trading might repeat.
  { id: "reliable", label: "realistic" },
  { id: "margin", label: "floor" },
  { id: "profit", label: "profit" },
  { id: "size", label: "size" },
];

/** Markets where one hour's trades crossed a band. Every number is measured. */
export function FlipsScreen() {
  const { league, data, error, retry, refresh } = useMarket();
  const [sort, setSort] = useState<Sort>("reliable");
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);

  if (!league) return <p className="muted">pick a league first</p>;
  if (error) {
    return (
      <div className="card">
        <p className="error">{error}</p>
        <button onClick={retry}>try again</button>
      </div>
    );
  }
  if (!data) return <p className="muted">reading the latest exchange snapshot…</p>;

  const rows = data.flips
    .filter((row) => flipMatches(row, query))
    .toSorted((a, b) =>
      sort === "margin"
        ? b.flip.profitFloor - a.flip.profitFloor
        : sort === "size"
          ? b.flip.size - a.flip.size
          : sort === "reliable"
            ? b.flip.profit * b.flip.profitFloor - a.flip.profit * a.flip.profitFloor
            : b.flip.profit - a.flip.profit,
    );

  return (
    <div className="stack">
      <div className="notice warn">
        <strong>note</strong>
        <span>
          rates exclude the gold fee, and the feed only publishes fills. re-check in game before
          trading
        </span>
      </div>

      <div className="toolbar">
        {/* Asks for the hour again, the feed publishes once an hour. */}
        <button
          disabled={busy}
          onClick={() => {
            setBusy(true);
            refresh();
            setTimeout(() => setBusy(false), 1200);
          }}
        >
          {busy ? "refreshing…" : "refresh"}
        </button>
        <span className="hint">
          snapshot{" "}
          {new Date(data.epoch * 1000).toLocaleTimeString([], {
            hour: "2-digit",
            minute: "2-digit",
          })}{" "}
          · the next lands a few minutes after the hour
        </span>
        <div className="tabs">
          {SORTS.map((option) => (
            <button
              key={option.id}
              className={sort === option.id ? "tab active" : "tab"}
              onClick={() => setSort(option.id)}
            >
              {option.label}
            </button>
          ))}
        </div>
        <input
          placeholder="filter by currency"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          spellCheck={false}
          aria-label="currency"
        />
        <span className="hint">
          {rows.length} opportunit{rows.length === 1 ? "y" : "ies"} this hour
        </span>
      </div>

      <p className="footnote">
        &ge; is both markets&rsquo; average fill, up to is the hour&rsquo;s best
      </p>

      <div className="cards flip-cards">
        {rows.map((row) => (
          <FlipCardView key={row.flip.path} row={row} divine={data.divine} />
        ))}
      </div>
      {rows.length === 0 && (
        <p className="muted">
          {query.trim() === ""
            ? "no market crossed a wide enough band this hour"
            : "no flip this hour involves that currency"}
        </p>
      )}
    </div>
  );
}

function FlipCardView({ row, divine }: { row: FlipCard; divine: number | undefined }) {
  const { flip } = row;
  // Exalted, divine from the same threshold a price uses.
  const profit = money(flip.profit, "ex", divine);
  return (
    <article className="card flip">
      <header className="flip-head">
        <Icon path={row.image} alt={row.name} />
        <strong>{row.name}</strong>
        <span className="flip-profit">
          {/* What an hour of ordinary fills pays. The best-fill number is the bonus: catching
              one market's low and another's high is not a solo move. */}
          <span className="big">≥ {percent(flip.profitFloor)}%</span>
          <span className="sub">up to +{percent(flip.profitPercent)}%</span>
        </span>
      </header>

      {/* What one unit of the header currency costs or fetches. */}
      <div className="trade">
        <div className="leg">
          <span className="label">buy at</span>
          <span className="amount">
            <Icon path={row.bought.image} alt={row.bought.name} />
            {fmt(flip.buy.amount)}
          </span>
          <span className="sub">{row.bought.name}</span>
        </div>
        <span className="arrow">→</span>
        <div className="leg">
          <span className="label">sell at</span>
          <span className="amount">
            <Icon path={row.sold.image} alt={row.sold.name} />
            {fmt(flip.sell.amount)}
          </span>
          <span className="sub">{row.sold.name}</span>
        </div>
      </div>

      <footer className="flip-foot">
        <span className="metric">
          <span className="label">max size</span>
          <b>{Math.round(flip.size).toLocaleString()}</b>
        </span>
        <span className="metric">
          <span className="label">profit</span>
          <b>
            {profit.text} {profit.unit}
          </b>
        </span>
        <span className={`risk ${flip.risk}`}>{flip.risk}</span>
      </footer>
    </article>
  );
}
