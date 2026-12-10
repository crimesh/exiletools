import { useMemo, useState } from "react";
import { convert, type MarketData, type Row } from "../../lib/market";
import { useMarket } from "../../hooks/useMarket";
import { Picker, nameOf } from "../../components/Picker";
import { Chart, Delta, fmt, Icon, money, Spark } from "./display";
import { useSettings } from "../../store/settings";

type Sort = "price" | "name" | "change";

/** Every currency the exchange traded this hour, in exalted, with the week's change. */
export function EconomyScreen() {
  const { league, data, error, retry } = useMarket();
  const favourites = useSettings((state) => state.favourites);
  const toggleFavourite = useSettings((state) => state.toggleFavourite);
  const [group, setGroup] = useState<string | undefined>();
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<Sort>("price");
  const [selected, setSelected] = useState<string | undefined>();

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

  return (
    <List
      data={data}
      favourites={favourites}
      toggle={toggleFavourite}
      group={group}
      setGroup={setGroup}
      query={query}
      setQuery={setQuery}
      sort={sort}
      setSort={setSort}
      selected={selected}
      setSelected={setSelected}
    />
  );
}

function List({
  data,
  favourites,
  toggle,
  group,
  setGroup,
  query,
  setQuery,
  sort,
  setSort,
  selected,
  setSelected,
}: {
  data: MarketData;
  favourites: string[];
  toggle: (path: string) => void;
  group: string | undefined;
  setGroup: (group: string | undefined) => void;
  query: string;
  setQuery: (query: string) => void;
  sort: Sort;
  setSort: (sort: Sort) => void;
  selected: string | undefined;
  setSelected: (path: string | undefined) => void;
}) {
  const rows = useMemo(() => {
    const filtered = data.rows
      .filter((row) => group === undefined || row.group === group)
      .filter((row) => matches(row.name, query));
    const order =
      sort === "name"
        ? (a: Row, b: Row) => a.name.localeCompare(b.name)
        : sort === "change"
          ? (a: Row, b: Row) => (b.change ?? -Infinity) - (a.change ?? -Infinity)
          : (a: Row, b: Row) => b.price - a.price;
    // Pinned rows stay on top whatever the sort.
    return filtered.toSorted(
      (a, b) =>
        Number(favourites.includes(b.path)) - Number(favourites.includes(a.path)) || order(a, b),
    );
  }, [data.rows, favourites, group, query, sort]);

  const movers = data.rows
    .filter((row) => row.change !== undefined)
    .toSorted((a, b) => Math.abs(b.change ?? 0) - Math.abs(a.change ?? 0))
    .slice(0, 3);

  const detail =
    selected === undefined ? undefined : data.rows.find((row) => row.path === selected);

  return (
    <div className="stack">
      <Converter data={data} />

      {movers.length > 0 && (
        <p className="movers">
          <span className="movers-label">7d movers</span>
          {movers.map((row) => (
            <span key={row.path}>
              {row.name} <Delta value={row.change} />
            </span>
          ))}
        </p>
      )}

      <div className="toolbar">
        <div className="pills">
          <button
            className={group === undefined ? "pill on" : "pill"}
            onClick={() => setGroup(undefined)}
          >
            all
          </button>
          {data.groups.map((id) => (
            <button
              key={id}
              className={group === id ? "pill on" : "pill"}
              onClick={() => setGroup(id)}
            >
              {id.toLowerCase()}
            </button>
          ))}
        </div>
        <select value={sort} onChange={(event) => setSort(event.target.value as Sort)}>
          <option value="price">dearest first</option>
          <option value="change">biggest movers</option>
          <option value="name">name a-z</option>
        </select>
        <input
          placeholder="filter"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          spellCheck={false}
        />
      </div>

      <div className={detail === undefined ? "detail" : "detail open"}>
        <ul className="pricelist">
          {rows.map((row) => (
            <RowLine
              key={row.path}
              row={row}
              base={data.base}
              divine={data.divine}
              pinned={favourites.includes(row.path)}
              onToggle={() => toggle(row.path)}
              active={row.path === selected}
              onSelect={() => setSelected(row.path === selected ? undefined : row.path)}
            />
          ))}
        </ul>
        {detail !== undefined && <Detail row={detail} base={data.base} divine={data.divine} />}
      </div>
      {rows.length === 0 && <p className="muted">nothing traded in this category this hour</p>}

      <p className="footnote">
        {rows.length} of {data.rows.length} currencies from GGG's exchange feed at{" "}
        {new Date(data.epoch * 1000).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
        , one {data.base.name.toLowerCase()} = 1
      </p>
    </div>
  );
}

function RowLine({
  row,
  base,
  pinned,
  onToggle,
  active,
  onSelect,
  divine,
}: {
  row: Row;
  base: MarketData["base"];
  divine: number | undefined;
  pinned: boolean;
  onToggle: () => void;
  active: boolean;
  onSelect: () => void;
}) {
  return (
    <li>
      <div className={active ? "pricerow on" : "pricerow"}>
        <button className="pricerow-main" onClick={onSelect} title={`${row.group}, open the chart`}>
          <Icon path={row.image} alt={row.name} />
          <span className="named">
            <strong>{row.name}</strong>
            <span className="meta">
              <span>{row.group}</span>
              <Delta value={row.change} />
            </span>
          </span>
          {row.trend.length > 1 && <Spark points={row.trend} />}
          <span className="value">
            <span className="big">{money(row.price, base.name.toLowerCase(), divine).text}</span>
            <span className="tick">
              per {money(row.price, base.name.toLowerCase(), divine).unit}
            </span>
          </span>
        </button>
        <button
          className={pinned ? "star on" : "star"}
          onClick={onToggle}
          title={pinned ? "unpin" : "pin to the top"}
        >
          ★
        </button>
      </div>
    </li>
  );
}

/** The chart, plus the numbers the row is too small to hold. */
function Detail({
  row,
  base,
  divine,
}: {
  row: Row;
  base: MarketData["base"];
  divine: number | undefined;
}) {
  const points = row.trend;
  const first = points[0]?.price;
  const last = points[points.length - 1]?.price;
  return (
    <aside className="card">
      <div className="card-head">
        <h2>{row.name}</h2>
        <span className="hint">{row.group}</span>
      </div>
      {last === undefined ? (
        <p className="hint">no history yet, the next snapshot adds a point</p>
      ) : (
        <div className="stats">
          <div className="stat-box">
            <span className="label">now</span>
            <b>{money(last, base.name.toLowerCase(), divine).text}</b>
            <span className="hint">{money(last, base.name.toLowerCase(), divine).unit}</span>
          </div>
          <div className="stat-box">
            <span className="label">7d</span>
            <b>
              <Delta value={row.change} />
            </b>
            <span className="hint">
              {first === undefined
                ? ""
                : `from ${money(first, base.name.toLowerCase(), divine).text}`}
            </span>
          </div>
        </div>
      )}
      {row.trend.length > 1 && <Chart points={points} base={base.name} divine={divine} />}
      <p className="footnote">one point per hourly snapshot, the feed only publishes what traded</p>
    </aside>
  );
}

function Converter({ data }: { data: MarketData }) {
  const [amount, setAmount] = useState("1");
  const [from, setFrom] = useState(data.base.path);
  const [to, setTo] = useState(
    data.rows.find((row) => row.name === "Divine Orb")?.path ??
      data.rows[0]?.path ??
      data.base.path,
  );
  // Sorted, the list runs to thousands and the feed's order is arbitrary.
  const options = [{ path: data.base.path, name: data.base.name }, ...data.rows].sort((a, b) =>
    a.name.localeCompare(b.name),
  );
  const result = convert(data, from, to, Number(amount) || 0);
  const back = convert(data, to, from);

  return (
    <section className="card converter">
      <div className="row">
        <input
          className="amount"
          value={amount}
          onChange={(event) => setAmount(event.target.value)}
          inputMode="decimal"
          aria-label="amount"
        />
        <Picker value={from} onChange={setFrom} options={options} label="currency" />
        <span className="arrow">→</span>
        <Picker value={to} onChange={setTo} options={options} label="currency" />
      </div>
      <div className="converter-result">
        <span className="big">
          {result === undefined ? "-" : `${fmt(result)} ${nameOf(options, to)}`}
        </span>
        {back !== undefined && (
          <span className="hint">
            1 {nameOf(options, to)} = {fmt(back)} {nameOf(options, from)}
          </span>
        )}
      </div>
    </section>
  );
}

function matches(name: string, query: string): boolean {
  return query.trim() === "" || name.toLowerCase().includes(query.trim().toLowerCase());
}
