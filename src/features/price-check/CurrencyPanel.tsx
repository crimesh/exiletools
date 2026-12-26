import { parseItemText, type ParsedItem } from "../../../src/core/trade";
import { useMarket } from "../../hooks/useMarket";
import type { FlipCard, MarketData, Row } from "../../lib/market";
import { Chart, Delta, fmt, Icon, money, percent } from "../economy/display";

/** A currency paste names itself under `Rarity: Currency`, a line the parser maps to rarity
 *  `unknown` since no trade search reads it. The exchange rate is the whole answer instead. */
export function currencyName(text: string): string | undefined {
  return /^(?:item class:[^\n]*\n)?rarity: currency\n([^\n-]+)/im.exec(text)?.[1]?.trim();
}

/** The paste as an item, when it is a currency. Cheap enough to run on every keystroke. */
export function currencyItem(text: string): ParsedItem | undefined {
  if (currencyName(text) === undefined) return undefined;
  try {
    return parseItemText(text);
  } catch {
    return undefined;
  }
}

/** "3/20" on a currency is how many the paste holds, not a quality. */
function stackSize(item: ParsedItem | undefined): number | undefined {
  const size = Number(item?.properties["Stack Size"]?.split("/")[0]);
  return Number.isFinite(size) && size > 0 ? size : undefined;
}

/** The row a paste is about. The base is not in `rows`, it is the unit they are quoted in and
 *  priced at exactly 1, so it is rebuilt here from `base`. */
export function rowOf(data: MarketData, name: string): Row | undefined {
  const found = data.rows.find((entry) => entry.name.toLowerCase() === name.toLowerCase());
  if (found !== undefined) return found;
  if (data.base.name.toLowerCase() !== name.toLowerCase()) return undefined;
  // The base is the unit, worth one of itself, with no week to compare against.
  return {
    path: data.base.path,
    name: data.base.name,
    ...(data.base.image === undefined ? {} : { image: data.base.image }),
    group: "Currency",
    price: 1,
    volume: 0,
    stock: 0,
    trend: [],
  };
}

/** The rate in exalted or divine, the stack's value, a chart and any flip this hour offers. */
export function CurrencyPanel({ item }: { item: ParsedItem }) {
  const { data, error, retry } = useMarket();
  if (error !== undefined) {
    return (
      <div className="card">
        <p className="error">{error}</p>
        <button onClick={retry}>try again</button>
      </div>
    );
  }
  // Outside the desktop app there is no snapshot to read.
  if (data === undefined) return <p className="hint">reading the exchange snapshot…</p>;
  const row = rowOf(data, item.baseType);
  // Not every name in a paste is traded: an untradeable one simply has no rate.
  if (row === undefined)
    return (
      <p className="hint">
        {item.baseType} did not trade in {data.league} this hour
      </p>
    );
  const hold = stackSize(item);
  const base = data.base.name.toLowerCase();
  const isBase = row.path === data.base.path;
  // The paste's own stack is what gets priced, a paste without one is a single unit.
  const count = hold ?? 1;
  const worth = money(row.price * count, base, data.divine);
  // Both icons come from the snapshot, not a source URL, a patch moves them.
  const divine = data.rows.find((entry) => entry.name === "Divine Orb");
  const unitImage = worth.unit === "div" ? divine?.image : data.base.image;

  return (
    <div className="currency-panel">
      {/* One line, the notation a player reads a trade in: how many, of what, for how much.
          "each" and "div" only crowded the icons on their baseline. */}
      <div className="currency-head">
        {isBase ? (
          <>
            <Icon path={data.base.image} alt={data.base.name} />
            <span className="hint">the unit every rate is quoted in</span>
          </>
        ) : (
          <>
            {/* One of a thing needs no number, the icon already says which thing. */}
            {count > 1 && <span className="count">{count}</span>}
            <Icon path={row.image} alt={row.name} />
            <span className="arrow">→</span>
            <span className="overlay-price">{worth.text}</span>
            <Icon path={unitImage} alt={worth.unit} />
            <Delta value={row.change} />
            <span className="hint">7d</span>
          </>
        )}
      </div>

      {row.trend.length > 1 ? (
        <Chart points={row.trend} base={data.base.name} divine={data.divine} dense />
      ) : (
        !isBase && <p className="hint">no history yet, the next hourly snapshot adds a point</p>
      )}
      <Flips data={data} flips={data.flips.filter((card) => card.flip.path === row.path)} />
    </div>
  );
}

/** "Divine Orb" is two words of noise in a 520px row, the icon says which orb. */
function short(name: string): string {
  return name
    .toLowerCase()
    .replace(/^orb of /, "")
    .replace(/ (orb|shard)$/, "");
}

/** Both legs at the hour's best fills, the floor that makes it real, and the size. */
function Flips({ data, flips }: { data: MarketData; flips: FlipCard[] }) {
  if (flips.length === 0) return null;
  return (
    <ul className="currency-flips">
      {flips.map(({ flip, bought, sold }) => {
        const profit = money(flip.profit, "ex", data.divine);
        return (
          <li key={flip.path}>
            <div className="flip-top">
              <span className="label">flip</span>
              <span>
                {fmt(flip.buy.amount)} {short(bought.name)} → {fmt(flip.sell.amount)}{" "}
                {short(sold.name)}
              </span>
              {/* The floor leads: the best-fill margin is one lucky print at each leg. */}
              <span className="up">≥ {percent(flip.profitFloor)}%</span>
              <span className="hint">up to +{percent(flip.profitPercent)}%</span>
              <span className={`risk ${flip.risk}`}>{flip.risk}</span>
            </div>
            <p className="flip-sub">
              {Math.round(flip.size).toLocaleString()} max · {profit.text} {profit.unit}
            </p>
          </li>
        );
      })}
    </ul>
  );
}
