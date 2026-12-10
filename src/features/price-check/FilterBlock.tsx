import { useState } from "react";
import type { PropertyFilter, QueryFilter } from "../../../src/core/trade";

/** The query's switches, shared by the overlay and the full screen. Parent owns state. */
export function FilterBlock({
  rawText,
  candidates,
  properties,
  off,
  bounds,
  propsOff,
  onToggle,
  onCycle,
  onBound,
  onPropsOff,
}: {
  /** Keys the boxes, so they reset with the item. */
  rawText: string;
  candidates: readonly QueryFilter[];
  properties: readonly PropertyFilter[];
  off: ReadonlySet<string>;
  bounds: Readonly<Record<string, { min?: number | ""; max?: number | "" }>>;
  propsOff: ReadonlySet<string>;
  onToggle: (line: string) => void;
  onCycle: (candidate: QueryFilter) => void;
  onBound: (line: string, bound: { min?: number | ""; max?: number | "" }) => void;
  onPropsOff: (keys: ReadonlySet<string>) => void;
}) {
  const [folded, setFolded] = useState(false);
  if (candidates.length === 0 && properties.length === 0) return null;

  const enabled = candidates.filter(
    (candidate) => candidate.filters.length > 0 && !off.has(candidate.line),
  ).length;
  const enabledCount =
    enabled + properties.filter((property) => !propsOff.has(property.key)).length;
  /** Rows that would show a bar but cannot, the paste stated no tier range. */
  const slideLess = candidates.filter(
    (candidate) =>
      candidate.filters.length > 0 &&
      !off.has(candidate.line) &&
      candidate.bounds === undefined &&
      candidate.derived.value?.min !== undefined,
  ).length;

  return (
    <div className="overlay-mods">
      {/* The count is also the warning, the click the escape from a ten-mod item. */}
      <button
        className="overlay-mods-head"
        onClick={() => setFolded(!folded)}
        aria-expanded={!folded}
      >
        <span className="label">filters</span>
        <span className={enabledCount === 0 ? "hint warn" : "hint"}>
          {enabledCount === 0
            ? "stats ignored"
            : `${enabledCount} of ${candidates.length + properties.length}`}
        </span>
        <span className="overlay-fold" aria-hidden>
          {folded ? "▸" : "▾"}
        </span>
      </button>

      {!folded && (
        <ul>
          {properties.map((property) => {
            const on = !propsOff.has(property.key);
            return (
              <li
                key={property.key}
                className={on ? "on prop" : "off prop"}
                onClick={() => {
                  const next = new Set(propsOff);
                  if (next.has(property.key)) next.delete(property.key);
                  else next.add(property.key);
                  onPropsOff(next);
                }}
              >
                <input
                  type="checkbox"
                  checked={on}
                  // The row's click is the switch, so the box must not bubble a second one.
                  onChange={(event) => event.stopPropagation()}
                  aria-label={property.label}
                />
                <div className="overlay-mod">
                  <div className="overlay-mod-line">
                    <span className="overlay-mod-text truncate">{property.label}</span>
                  </div>
                </div>
              </li>
            );
          })}

          {candidates.map((candidate) => {
            // In the search, dropped, or no stat to search for. The last shows why.
            const noStat = candidate.filters.length === 0;
            // The user's state, not the plan's, which is from the previous search.
            const on = !off.has(candidate.line) && !noStat;
            const derived = candidate.derived.value?.min;
            const bound = bounds[candidate.line];
            // The tier's span, when the paste stated one.
            const range = candidate.bounds;
            return (
              <li
                key={candidate.line}
                className={noStat ? "none" : on ? "on" : "off"}
                // The whole row: a 12px box in a window that never takes focus is a click
                // on the game.
                onClick={() => !noStat && onToggle(candidate.line)}
              >
                <input
                  type="checkbox"
                  checked={on}
                  disabled={noStat}
                  onChange={(event) => event.stopPropagation()}
                  aria-label={candidate.line}
                />
                <div className="overlay-mod">
                  <div className="overlay-mod-line">
                    <span className="overlay-mod-text truncate" title={candidate.line}>
                      {candidate.line}
                    </span>
                    {/* Gold is where a roll is worth paying for. */}
                    {candidate.tier !== undefined && candidate.tier <= 2 && (
                      <span className={`overlay-tier t${candidate.tier}`}>T{candidate.tier}</span>
                    )}
                    {/* Only the exceptional stats get a chip, clicking it switches candidates. */}
                    {!noStat && (candidate.labels[candidate.pick] ?? "explicit") !== "explicit" && (
                      <button
                        className="linklike overlay-tag"
                        disabled={candidate.filters.length < 2}
                        onClick={(event) => {
                          event.stopPropagation();
                          onCycle(candidate);
                        }}
                        title={
                          candidate.filters.length > 1
                            ? `switch which stat this line filters on (${candidate.filters.length})`
                            : "the stat this line filters on"
                        }
                      >
                        {candidate.labels[candidate.pick]}
                        {candidate.filters.length > 1 && " ↔"}
                      </button>
                    )}
                    {/* A binary mod has no roll, only its switch. */}
                    {!noStat && derived !== undefined && (
                      <span className="overlay-bounds" onClick={(event) => event.stopPropagation()}>
                        <RollInput
                          // Keyed by value too, the bar writes the same number.
                          key={`${rawText}/${candidate.line}/min/${bound?.min ?? derived}`}
                          value={bound?.min ?? derived}
                          placeholder="min"
                          aria-label={`minimum ${candidate.line}`}
                          onCommit={(min) => onBound(candidate.line, { ...bound, min })}
                        />
                        <RollInput
                          key={`${rawText}/${candidate.line}/max`}
                          value={bound?.max ?? ""}
                          placeholder="max"
                          aria-label={`maximum ${candidate.line}`}
                          onCommit={(max) => onBound(candidate.line, { ...bound, max })}
                        />
                      </span>
                    )}
                  </div>
                  {/* Drag sets the same minimum the box holds. */}
                  {!noStat && range !== undefined && on && (
                    <span className="overlay-range" onClick={(event) => event.stopPropagation()}>
                      <input
                        type="range"
                        min={range.min}
                        max={range.max}
                        step="1"
                        // Clamped, the derived floor sits a tolerance below the roll.
                        value={Math.max(
                          range.min,
                          Math.min(
                            range.max,
                            typeof bound?.min === "number" ? bound.min : (derived ?? range.min),
                          ),
                        )}
                        aria-label={`minimum ${candidate.line}`}
                        onChange={(event) =>
                          onBound(candidate.line, { ...bound, min: Number(event.target.value) })
                        }
                        onKeyDown={(event) => {
                          if (event.key !== "Escape") event.stopPropagation();
                        }}
                      />
                      <span className="overlay-range-end">{range.min}</span>
                      <span className="overlay-range-end">{range.max}</span>
                    </span>
                  )}
                  {noStat && <span className="hint">no matching stat</span>}
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {/* Bars need tier ranges, only advanced item text carries them. Said once. */}
      {!folded && slideLess > 0 && (
        <p className="hint">no roll bars: this paste has no tier ranges</p>
      )}
    </div>
  );
}

/** Text lives here, not in the store, so a half-typed `-` is not a search. */
function RollInput({
  value,
  onCommit,
  placeholder,
  ...rest
}: {
  value: number | "";
  onCommit: (value: number | "") => void;
  placeholder: "min" | "max";
  "aria-label": string;
}) {
  const [text, setText] = useState(String(value));

  /** Enter or blur, not per keystroke. Every commit is a search. */
  function commit() {
    if (text === "") return onCommit("");
    const parsed = Number(text);
    if (Number.isFinite(parsed)) onCommit(parsed);
    else setText(String(value));
  }

  return (
    <input
      {...rest}
      className="overlay-roll"
      type="number"
      step="any"
      value={text}
      placeholder={placeholder}
      onChange={(event) => setText(event.target.value)}
      onBlur={() => {
        commit();
        // Snap back, so a half-typed value cannot linger as text the search never saw.
        setText(String(value));
      }}
      onKeyDown={(event) => {
        if (event.key === "Enter") commit();
        // Escape closes the window whatever has focus.
        if (event.key !== "Escape") event.stopPropagation();
      }}
      onWheel={(event) => event.stopPropagation()}
    />
  );
}
