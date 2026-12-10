import { useEffect, useMemo, useState } from "react";
import type { CraftBase, CraftPool } from "../../../src/core/pob/types";
import {
  chaosChance,
  confidence,
  groupChances,
  matchMods,
  orbsFor,
  slotFor,
  targetChances,
  weighedShare,
  weightsFor,
  type GroupChance,
  type ModMatch,
  type Target,
} from "../../../src/core/data";
import { engine } from "../../lib/ipc";
import { useMarket } from "../../hooks/useMarket";
import { money } from "../economy/display";

/** Orbs to land any one wanted mod. An orb swaps one random affix, so one orb gives one mod. */
export function CraftScreen() {
  const { data } = useMarket();
  const [bases, setBases] = useState<CraftBase[] | undefined>();
  const [error, setError] = useState<string | undefined>();
  const [base, setBase] = useState("");
  const [ilvl, setIlvl] = useState(82);
  const [pool, setPool] = useState<CraftPool | undefined>();
  const [targets, setTargets] = useState<Target[]>([]);
  // Kept after the pool clears, so a picked row's chips survive a half-typed base name.
  const [poolTags, setPoolTags] = useState<ReadonlyMap<string, string[]>>(new Map());
  const [catalysts, setCatalysts] = useState<ReadonlyMap<string, string>>(new Map());

  useEffect(() => {
    engine.craftBases().then(setBases, (reason: unknown) => setError(message(reason)));
  }, []);

  // One request per base and ilvl, the pool feeds every number below.
  useEffect(() => {
    // Clearing the base clears the pool too, or the last item's numbers would linger.
    if (base === "") {
      setPool(undefined);
      return;
    }
    let live = true;
    setPool(undefined);
    engine.craftMods(base, ilvl, weightsFor(slotFor(base))).then(
      (value) => {
        if (!live) return;
        setPool(value);
        const tags = new Map<string, string[]>();
        const needs = new Map<string, string>();
        for (const group of groupChances(value.tiers).values()) {
          tags.set(group.group, group.tags);
          if (group.catalyst !== undefined) needs.set(group.group, group.catalyst);
        }
        setPoolTags(tags);
        setCatalysts(needs);
      },
      (reason: unknown) => {
        if (live) setError(message(reason));
      },
    );
    return () => {
      live = false;
    };
  }, [base, ilvl]);

  const groups = useMemo(() => (pool === undefined ? undefined : groupChances(pool.tiers)), [pool]);

  // A parked mod keeps its tier, it just stops counting: how "with" and "without" compare.
  const live = useMemo(() => targets.filter((target) => target.on), [targets]);
  const perOrb = useMemo(
    () => (groups === undefined ? undefined : chaosChance(live, groups)),
    [live, groups],
  );
  const pieces = useMemo(
    () => (groups === undefined ? [] : targetChances(live, groups)),
    [live, groups],
  );
  // The total line: the targets' slot chances summed.
  const anySlot = pieces.reduce((sum, piece) => sum + piece.perSlot, 0);
  // Undefined until typed, the box then shows the live expected orb count.
  const [typed, setTyped] = useState<string | undefined>();
  // The same number the stat above shows, so box and figure never disagree.
  const expected = perOrb === undefined || perOrb <= 0 ? 1 : Math.max(1, Math.round(1 / perOrb));
  const orbs = typed === undefined ? String(expected) : typed;
  // How much of this pool carries the game's own weights.
  const weighed = useMemo(() => (pool === undefined ? 0 : weighedShare(pool.tiers)), [pool]);
  const chaos = useMemo(
    () => data?.rows.find((row) => row.path === "Metadata/Items/Currency/CurrencyRerollRare"),
    [data],
  );

  if (error !== undefined) {
    return (
      <div className="card">
        <p className="error">{error}</p>
      </div>
    );
  }
  if (bases === undefined) return <p className="muted">reading the item bases…</p>;

  return (
    <div className="stack">
      <div className="card">
        <div className="row">
          <label className="field">
            <span className="label">item</span>
            <BasePicker bases={bases} value={base} onChange={setBase} />
          </label>
          <label className="field">
            <span className="label">item level</span>
            <input
              type="number"
              min={1}
              max={100}
              value={ilvl}
              onChange={(event) =>
                setIlvl(Math.max(1, Math.min(100, Number(event.target.value) || 1)))
              }
            />
          </label>
        </div>
        {pool !== undefined && (
          <p className="hint after">
            {pool.prefixes} prefixes and {pool.suffixes} suffixes can roll at ilvl {pool.ilvl}
          </p>
        )}
      </div>

      {groups !== undefined && (
        <div className="card">
          <div className="card-head">
            <h2>mods you want</h2>
            <span className="hint">any one of them is enough</span>
          </div>
          <TargetPicker
            groups={groups}
            tags={poolTags}
            catalysts={catalysts}
            targets={targets}
            onChange={setTargets}
          />
        </div>
      )}

      {perOrb !== undefined && live.length > 0 && (
        <div className="card">
          <div className="card-head">
            <h2>odds</h2>
            <span className="hint">one chaos orb swaps one random mod</span>
          </div>
          <table className="craft-table">
            <thead>
              <tr>
                <th>affix</th>
                <th>side</th>
                <th className="num">one slot</th>
                <th className="num">1 in</th>
                <th className="num">one orb</th>
                <th className="num">1 in</th>
              </tr>
            </thead>
            <tbody>
              {pieces.map((piece) => (
                <tr key={piece.group}>
                  <td>{piece.text}</td>
                  <td className="dim">{piece.side}</td>
                  <td className="num">{percent(piece.perSlot)}</td>
                  <td className="num dim">
                    {round(piece.perSlot > 0 ? 1 / piece.perSlot : Infinity)}
                  </td>
                  <td className="num">{percent(piece.perSlot / 2)}</td>
                  <td className="num dim">
                    {round(piece.perSlot > 0 ? 2 / piece.perSlot : Infinity)}
                  </td>
                </tr>
              ))}
              <tr className="total">
                <td>{pieces.length === 1 ? "one mod" : `any of ${pieces.length}`}</td>
                <td />
                <td className="num">{percent(anySlot)}</td>
                <td className="num dim">{round(anySlot > 0 ? 1 / anySlot : Infinity)}</td>
                <td className="num">{percent(perOrb)}</td>
                <td className="num dim">{round(perOrb > 0 ? 1 / perOrb : Infinity)}</td>
              </tr>
            </tbody>
          </table>

          <div className="odds">
            <div>
              <span className="label">one orb, any of them</span>
              <b>{percent(perOrb)}</b>
              <span className="hint">1 in {round(expected)} orbs</span>
            </div>
            <div>
              <span className="label">orbs in expectation</span>
              <b>{perOrb > 0 ? round(expected) : "∞"}</b>
              <span className="hint">{total(perOrb, chaos?.price, data?.divine)}</span>
            </div>
          </div>

          <p className="after-line">
            chance after
            <input
              className="count"
              type="text"
              inputMode="numeric"
              value={orbs}
              aria-label="orbs"
              size={Math.max(2, orbs.length)}
              onChange={(event) => setTyped(event.target.value.replace(/[^0-9]/g, "").slice(0, 6))}
              // Empty means "back to the expected count", not 1.
              onBlur={() =>
                setTyped((value) => (value === "" || value === "0" ? undefined : value))
              }
            />
            orbs: <b>{percent(confidence(perOrb, Number(orbs) || 1))}</b>
            <span className="dim">
              · 90% at {round(orbsFor(perOrb, 0.9))}, 99% at {round(orbsFor(perOrb, 0.99))}
            </span>
          </p>

          <p className="after-line source">
            {weightNote(weighed)}
            {chaos === undefined ? "" : ` · chaos at ${cost(chaos.price, data?.divine)}`}
          </p>
        </div>
      )}
    </div>
  );
}

/** Type a mod, pick it from the pool, then say how good a tier you will take. */
function TargetPicker({
  groups,
  tags,
  catalysts,
  targets,
  onChange,
}: {
  groups: ReadonlyMap<string, GroupChance>;
  tags: ReadonlyMap<string, string[]>;
  catalysts: ReadonlyMap<string, string>;
  targets: Target[];
  onChange: (next: Target[]) => void;
}) {
  const [query, setQuery] = useState("");
  const matches = useMemo(() => matchMods(query, groups).slice(0, 10), [query, groups]);

  const add = (match: ModMatch) => {
    onChange([
      ...targets,
      {
        group: match.group,
        text: match.text,
        side: match.side,
        tiers: match.tiers,
        // Best tier the ilvl allows, not every tier: a mod you would not wear is not worth
        // pricing. The select widens it.
        atLeast: 1,
        on: true,
      },
    ]);
    setQuery("");
  };
  const setTier = (group: string, atLeast: Target["atLeast"]) =>
    onChange(targets.map((target) => (target.group === group ? { ...target, atLeast } : target)));

  return (
    <>
      <input
        className="grow"
        placeholder="type a mod, e.g. level of all minion skills"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        spellCheck={false}
        aria-label="mod"
      />

      {query.trim() !== "" && (
        <ul className="mod-list after">
          {matches.map((match) => {
            const taken = targets.some((target) => target.group === match.group);
            return (
              <li key={match.group}>
                <button
                  className="mod-hit"
                  disabled={taken}
                  onClick={() => add(match)}
                  title={catalystText(match.tags.join(", "), match.catalysts[0])}
                >
                  <span className="chip">{match.side}</span>
                  <span className="grow">{match.text}</span>
                  {match.tags.length > 0 && (
                    <span className="chip type">{match.tags.join(" · ")}</span>
                  )}
                  <span className="dim">{(match.chance * 100).toFixed(1)}% of that side</span>
                </button>
              </li>
            );
          })}
          {matches.length === 0 && <li className="muted">nothing in this pool matches</li>}
        </ul>
      )}

      {targets.length > 0 && (
        <div className="picks after">
          {targets.map((target) => {
            const own = tags.get(target.group) ?? [];
            const index = target.atLeast === "any" ? target.tiers.length - 1 : target.atLeast - 1;
            const worst = target.tiers[index] ?? target.text;
            return (
              <div className={target.on ? "pick-row" : "pick-row off"} key={target.group}>
                <button
                  className="toggle"
                  aria-pressed={target.on}
                  title={target.on ? "stop counting this mod" : "count this mod again"}
                  onClick={() =>
                    onChange(
                      targets.map((other) =>
                        other.group === target.group ? { ...other, on: !other.on } : other,
                      ),
                    )
                  }
                >
                  {target.on ? "on" : "off"}
                </button>
                <span className="chip">{target.side}</span>
                {/* The type, hovering says which catalyst a quality would need. */}
                {own.length > 0 && (
                  <button
                    className="chip type"
                    title={catalystText(own.join(", "), catalysts.get(target.group))}
                  >
                    {own.join(" · ")}
                  </button>
                )}
                {/* The worst tier the player accepted, so the line never promises the top roll. */}
                <span className="pick-text">{worst}</span>
                <select
                  value={String(target.atLeast)}
                  onChange={(event) =>
                    setTier(
                      target.group,
                      event.target.value === "any" ? "any" : Number(event.target.value),
                    )
                  }
                  aria-label={`tier for ${target.text}`}
                >
                  <option value="any">any of {target.tiers.length} tiers</option>
                  {target.tiers.map((text, index) =>
                    // The last tier is "any", so only better ones get an option. A single-tier
                    // group still needs its option, or the default `1` selects nothing.
                    index === target.tiers.length - 1 && target.tiers.length > 1 ? null : (
                      <option key={text} value={index + 1} title={text}>
                        T{index + 1} or better
                      </option>
                    ),
                  )}
                </select>
                <button
                  className="linklike danger"
                  onClick={() => onChange(targets.filter((other) => other.group !== target.group))}
                >
                  remove
                </button>
              </div>
            );
          })}
        </div>
      )}
    </>
  );
}

function BasePicker({
  bases,
  value,
  onChange,
}: {
  bases: readonly CraftBase[];
  value: string;
  onChange: (name: string) => void;
}) {
  const [typed, setTyped] = useState<string>();
  return (
    <>
      <input
        list="craft-bases"
        value={typed ?? value}
        placeholder="search an item base"
        onChange={(event) => {
          const name = event.target.value;
          const exact = bases.some((entry) => entry.name === name);
          // Half-typed text is not a base: its pool would be about a different item.
          setTyped(exact ? undefined : name);
          onChange(exact ? name : "");
        }}
        onBlur={() => setTyped(undefined)}
        aria-label="base"
        spellCheck={false}
      />
      <datalist id="craft-bases">
        {bases.map((entry) => (
          <option key={entry.name} value={entry.name} />
        ))}
      </datalist>
    </>
  );
}

/** A probability as the table wants it: 0.057% for long shots, 1.2% for the rest. */
function percent(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return "—";
  return `${(value * 100).toFixed(value < 0.001 ? 3 : value < 0.01 ? 2 : 1)}%`;
}

/** Orbs are counted, not measured: "about 28", not "28.4". */
function round(value: number): string {
  if (!Number.isFinite(value)) return "-";
  return value >= 100 ? Math.round(value).toLocaleString() : value.toFixed(value >= 10 ? 0 : 1);
}

/** Whether these odds rest on the game's weights or PoB's flat 1. Said out loud, not implied. */
function weightNote(weighed: number): string {
  const share = Math.round(weighed * 100);
  if (share === 100) return "the game's own spawn weights";
  if (share === 0)
    return "PoB has no weights for this base, so every tier counts the same and these odds run high";
  return `${share}% of this pool carries the game's weights, the rest counts as 1`;
}

/** What that many orbs cost, or why there is no price to give. */
function total(perOrb: number, chaos: number | undefined, divine: number | undefined): string {
  if (perOrb <= 0) return "no chance, so no price";
  if (chaos === undefined) return "no chaos price this hour";
  return `about ${cost((1 / perOrb) * chaos, divine)}`;
}

function cost(value: number, divine: number | undefined): string {
  const amount = money(value, "ex", divine);
  return `${amount.text} ${amount.unit}`;
}

/** A hover states the pairing only: which catalyst, for which type. */
function catalystText(type: string, catalyst: string | undefined): string {
  return catalyst === undefined ? `${type}: no catalyst` : `${catalyst}: ${type}`;
}

function message(reason: unknown): string {
  return reason instanceof Error ? reason.message : String(reason);
}
