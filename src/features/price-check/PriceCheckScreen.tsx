import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { CopyName } from "./CopyName";
import { DiffTable } from "./DiffTable";
import { ListingDetail } from "./ListingDetail";
import { FilterBlock } from "./FilterBlock";
import { Spread } from "./Spread";
import { LoadMore } from "./LoadMore";
import { useBuildDiffs } from "../../store/diffs";
import { useBuildName } from "../../store/planner";
import { orderByDelta } from "../../lib/compare";
import { DeltaCell, DiffControls, listingPrice, shortName } from "./DeltaCell";
import { usePriceCheck } from "../../store/pricecheck";
import { useSettings } from "../../store/settings";
import {
  clipboardSearchOptions,
  client,
  planQuery,
  searchClipboard,
  searchUrlTarget,
} from "../../lib/trade";
import { useMarket } from "../../hooks/useMarket";
import { useHistory } from "../../store/history";
import { defaultContext, parseItemText, searchPageUrl } from "../../../src/core/trade";
import { isTauri, openExternal } from "../../lib/env";
import { Budget } from "../../components/Budget";
import { byDanger, modWeight, readWaystone, unrecognised } from "../../lib/waystone";
import { useWaystones } from "../../store/waystone";
import { sameSession } from "../../lib/related";
import { shortAmount } from "../../lib/trade";
import { shownLeague } from "../../lib/league";
import { CurrencyPanel, currencyItem } from "./CurrencyPanel";
import { PRICE_FOCUS, PRICE_RUN } from "../../lib/keys";

/** Every screen but this one needs telling where to go, so the callback is passed in. */
export function PriceCheckScreen({ onOpen }: { onOpen: () => void }) {
  const {
    rawText,
    setText,
    item,
    plan,
    listings,
    total,
    league: foundLeague,
    queryId,
    state,
    error,
    off,
    pick,
    bounds,
    propsOff,
    relaxed,
    setOff,
    setPick,
    setBounds,
    setPropsOff,
    planned,
    forget,
    start,
    succeed,
    fail,
  } = usePriceCheck();
  const { league, pseudo } = useSettings();
  const addToHistory = useHistory((s) => s.add);
  // A URL paste has no item, so the history's query name is its only label.
  const historyLabel = useHistory((s) => s.entries.find((e) => e.text === rawText)?.label);
  const busy = state === "parsing" || state === "searching";
  const { diffs, toggle: toggleDiff, compareAll, clear: clearDiffs } = useBuildDiffs();
  // What the diff is measured against. Each window has its own store but the same localStorage.
  const buildName = useBuildName();
  // For the converted figure beside each price, already cached when another screen loaded it.
  const { data: market } = useMarket();
  /** Two items can be read side by side. */
  const [opened, setOpened] = useState<ReadonlySet<string>>(new Set());
  /** A stat to order the rows by, set when a row is compared. */
  const [byDelta, setByDelta] = useState<string | undefined>(undefined);
  const box = useRef<HTMLTextAreaElement>(null);
  // `/` and `ctrl+enter` arrive from the window's own listener, which cannot reach this box.
  const latest = useRef({ run: () => {} });
  latest.current.run = () => void run();
  const measured = listings.filter((listing) => diffs[listing.id]?.result !== undefined).length;
  // A pasted trade URL is a search, not an item, and carries its own league.
  const search = searchUrlTarget(rawText);
  // A currency has an exchange rate, not a list of sellers, so it never reaches the search.
  const currency = currencyItem(rawText);
  const shown = shownLeague(rawText, league, state, foundLeague);
  // A saved profile overrides the table, the same one the waystone screen applies.
  const waystoneOverrides = useWaystones(
    (s) => s.profiles.find((profile) => profile.id === s.active)?.overrides,
  );
  const historyEntries = useHistory((s) => s.entries);
  const nearby = sameSession(historyEntries, rawText);
  // Waystones get a danger score from the same text.
  const dangerOptions = waystoneOverrides === undefined ? {} : { overrides: waystoneOverrides };
  const danger = readWaystone(rawText, dangerOptions);
  // Named once so the sentence and the count cannot disagree.
  const guessed = danger === undefined ? 0 : unrecognised(danger);
  // A trade search for waystones answers with maps, so every row can be scored like one.
  const scoredRows = useMemo(
    () =>
      listings.map((listing) => ({
        listing,
        score: readWaystone(listing.itemText, dangerOptions),
      })),
    [listings, waystoneOverrides],
  );
  const waystones = scoredRows.flatMap((row) =>
    row.score === undefined ? [] : [{ ...row, score: row.score }],
  );
  /** A waystone search is ordered by danger, any other by price or the picked stat. */
  const tableRows = useMemo(() => {
    const scored = new Map(waystones.map((row) => [row.listing.id, row.score]));
    const withScore = (listing: (typeof listings)[number]) => ({
      listing,
      score: scored.get(listing.id),
    });
    if (byDelta !== undefined) return orderByDelta(listings, diffs, byDelta).map(withScore);
    // A row with no diff sorts last, not as a zero.
    if (waystones.length === 0) return scoredRows;
    return byDanger(waystones);
  }, [listings, diffs, byDelta, scoredRows, waystones.length]);

  /** The query the results on screen came from. The store is shared with the overlay, so the
   * state that arrives with the results may not be the state that built them. */
  const searched = useRef<{ text: string; sig: string } | undefined>(undefined);

  /** What the current results were built from, filters included. */
  function signature(): string {
    return JSON.stringify([
      rawText,
      Array.from(off).toSorted(),
      pick,
      bounds,
      Array.from(propsOff).toSorted(),
      pseudo,
    ]);
  }

  // A filter is a change to the question, so it asks again. Debounced, a search costs a slot.
  useEffect(() => {
    if (item === undefined || state !== "done" || league === undefined) return;
    if (searchUrlTarget(rawText) !== undefined) return;
    // A new paste is not a filter change, it waits for the button.
    if (searched.current === undefined || searched.current.text !== rawText) return;
    if (searched.current.sig === signature()) return;
    const timer = setTimeout(() => void run(), 300);
    return () => clearTimeout(timer);
    // Filters only, `run` reads the rest of the state when it fires.
  }, [off, pick, bounds, propsOff, pseudo]);

  // Rows belong to the text they were searched for: a new paste must not show the old item's
  // prices while it waits for the button. Runs before the plan effect so it clears first.
  useEffect(() => {
    forget();
    clearDiffs();
    setByDelta(undefined);
  }, [rawText]);

  // Built here, not searched: the filters must be editable before a slot is spent. The stat
  // index is static data, cached for an hour, and free. A URL brings its own query and a
  // currency is answered from memory, so neither builds one.
  useEffect(() => {
    if (rawText.trim() === "" || search !== undefined || currency !== undefined) return;
    let live = true;
    void client
      .statIndex()
      .then((index) => {
        if (!live) return;
        planned(planQuery(parseItemText(rawText), index, clipboardSearchOptions()));
      })
      // A failed parse or a failed fetch leaves the plan as it was, the button still reports why.
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [rawText, search, currency, planned]);

  // The window's key handler knows the chord, not this box, so `run` goes through the ref and
  // the listener is registered once.
  useEffect(() => {
    const focus = () => {
      box.current?.focus();
      box.current?.select();
    };
    const runIt = () => latest.current.run();
    window.addEventListener(PRICE_FOCUS, focus);
    window.addEventListener(PRICE_RUN, runIt);
    return () => {
      window.removeEventListener(PRICE_FOCUS, focus);
      window.removeEventListener(PRICE_RUN, runIt);
    };
  }, []);

  async function run() {
    // The exchange answers this one, and it needs no league of its own: its snapshot has one.
    const priced = currencyItem(rawText);
    if (priced !== undefined) {
      clearDiffs();
      setByDelta(undefined);
      succeed({ item: priced, listings: [], total: 0 });
      return;
    }
    if (!league && search === undefined) return fail("pick a league first");
    clearDiffs();
    // The old deltas were measured against the old item.
    setByDelta(undefined);
    start();
    try {
      const result = await searchClipboard(rawText, league, clipboardSearchOptions());
      searched.current = { text: rawText, sig: signature() };
      succeed({
        item: result.item,
        plan: result.plan,
        listings: result.listings,
        ids: result.ids,
        total: result.total,
        league: result.league,
        queryId: result.queryId,
      });
      // Both kinds: a URL re-opens as the same search, a check only once it is favouritable.
      addToHistory({
        text: rawText,
        league: result.league,
        total: result.total,
        ...(result.item === undefined ? { label: result.label } : {}),
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      fail(
        err instanceof Error && err.name === "NotAnItem"
          ? message
          : `price check failed: ${message}`,
      );
    }
  }

  return (
    <div className="stack">
      <section className="card">
        <div className="card-head">
          <h2>item</h2>
          <div className="row">
            <span className="hint">
              {/* A currency has one rate, so there is no league to pick and no count to report. */}
              {currency !== undefined
                ? "exchange rate"
                : shown === undefined
                  ? "no league picked"
                  : state === "done"
                    ? `${total} listings in ${shown}`
                    : shown}
            </span>
            {/* The same search on GGG's page, which has bulk buy and the whisper. */}
            {queryId !== undefined && shown !== undefined && (
              <button
                className="linklike"
                onClick={() => void openExternal(searchPageUrl(defaultContext(), shown, queryId))}
              >
                open on trade site
              </button>
            )}
            {isTauri && rawText.trim() !== "" && search === undefined && currency === undefined && (
              <button
                className="linklike"
                onClick={() => toggleDiff(rawText, "item")}
                disabled={diffs.item?.pending === true || rawText.trim() === ""}
              >
                {diffs.item?.pending === true
                  ? "comparing…"
                  : diffs.item === undefined
                    ? "vs build"
                    : "hide"}
              </button>
            )}
            {/* The paste is planned locally, so the click is the only thing that spends a
                rate-limit slot, and a filter change afterwards asks again on its own. */}
            <button
              className="primary"
              onClick={() => void run()}
              disabled={busy || rawText.trim() === ""}
              title="ctrl+enter"
            >
              {busy ? "checking…" : "price check"}
            </button>
          </div>
        </div>

        <textarea
          className="code-input"
          ref={box}
          value={rawText}
          placeholder="paste item text or a trade search URL, or press the hotkey in game"
          onChange={(e) => setText(e.target.value)}
          spellCheck={false}
        />

        {error && <p className="error">{error}</p>}

        {(item ?? search) && (
          <p className="hint after">
            {item !== undefined ? (
              <>
                {/* A currency parses as `unknown`, which says nothing. Its class does. */}
                {item.rarity === "unknown" ? (item.itemClass ?? "") : item.rarity} {item.baseType}
                {item.name ? `, ${item.name}` : ""}
                {item.itemLevel === undefined ? "" : ` · ilvl ${item.itemLevel}`}
              </>
            ) : (
              (historyLabel ?? "trade search")
            )}
          </p>
        )}

        {currency !== undefined && (
          <div className="after section">
            <CurrencyPanel item={currency} />
          </div>
        )}

        {diffs.item?.error !== undefined && <p className="error after">{diffs.item.error}</p>}

        {diffs.item?.result !== undefined && (
          <div className="after section">
            <DiffTable diff={diffs.item.result} />
          </div>
        )}

        {plan !== undefined && search === undefined && currency === undefined && (
          <div className="after">
            <FilterBlock
              rawText={rawText}
              candidates={plan.candidates}
              properties={plan.properties}
              off={off}
              bounds={bounds}
              propsOff={propsOff}
              onToggle={(line) => {
                const next = new Set(off);
                if (next.has(line)) next.delete(line);
                else next.add(line);
                setOff(next);
              }}
              onCycle={(candidate) =>
                setPick({
                  ...pick,
                  [candidate.line]: (candidate.pick + 1) % candidate.filters.length,
                })
              }
              onBound={setBounds}
              onPropsOff={setPropsOff}
            />
          </div>
        )}

        {plan !== undefined && plan.properties.some((property) => !propsOff.has(property.key)) && (
          <p className="hint after">
            filtered on{" "}
            {plan.properties
              .filter((property) => !propsOff.has(property.key))
              .map((property) => property.label)
              .join(" · ")}
          </p>
        )}

        {relaxed && <p className="hint after">no exact match, one mod made optional</p>}

        {plan?.pseudo !== undefined && (
          <p className="hint after">
            {plan.pseudo.replaced.length} lines summed into {plan.pseudo.label} {plan.pseudo.min}
          </p>
        )}

        {plan && plan.skipped.length > 0 && (
          <p className="hint after">
            {plan.skipped.length} mod{plan.skipped.length === 1 ? "" : "s"} not used:{" "}
            {plan.skipped.map((s) => s.line).join(", ")}
          </p>
        )}
      </section>

      {/* What else was checked in the same sitting. Local history only, no extra search. */}
      {nearby.length > 0 && (
        <section className="card">
          <div className="card-head">
            <h2>checked around this one</h2>
            <span className="hint">same 15 minutes, from the history</span>
          </div>
          <div className="row nearby">
            {nearby.map((entry) => (
              <button
                key={entry.id}
                className="linklike"
                onClick={() => {
                  setText(entry.text);
                  onOpen();
                }}
                title={entry.text.split("\n").slice(0, 3).join(" · ")}
              >
                {entry.label}
              </button>
            ))}
          </div>
        </section>
      )}

      {/* A waystone is an item, so the same text scores it. */}
      {danger && (
        <div className={`danger-block danger-${danger.level}`}>
          <strong>{danger.level}</strong>
          <span className="muted"> danger · score {danger.score}</span>
          {guessed > 0 && (
            <span className="muted">
              {" "}
              · {guessed} mod{guessed === 1 ? "" : "s"} not recognised, guessed at 15
            </span>
          )}
          <ul>
            {danger.findings.map((finding) => (
              <li key={finding.text}>
                {finding.text} <span className="muted">· {finding.reason}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {listings.length === 0 && !busy && currency === undefined && (
        <section className="card empty">
          {/* A pasted item waits for the button, a blank list is not always "nothing typed". */}
          <p className="hint">
            {rawText.trim() === ""
              ? "no listings yet, paste an item above"
              : searched.current?.text === rawText
                ? "no listings"
                : "press search"}
          </p>
        </section>
      )}

      {listings.length > 0 && (
        <section className="card table-card">
          <div className="card-head">
            <div className="row">
              <h2>listings</h2>
              <Budget />
            </div>
          </div>
          {/* Same row as the overlay's controls, same order. */}
          <div className="row listing-controls">
            {isTauri ? (
              <DiffControls
                listings={listings}
                measured={measured}
                {...(byDelta === undefined ? {} : { byDelta })}
                onCompareAll={() =>
                  compareAll(
                    listings.map((listing) => ({ id: listing.id, itemText: listing.itemText })),
                  )
                }
                onByDelta={setByDelta}
                build={buildName}
              />
            ) : (
              <span className="hint">cheapest first, unstacked</span>
            )}
            <Spread listings={listings} />
          </div>
          <table>
            <thead>
              <tr>
                <th className="num">price</th>
                <th>item</th>
                <th className="num">ilvl</th>
                <th>seller</th>
                {isTauri && waystones.length > 0 && <th className="num">danger</th>}
                {isTauri && waystones.length === 0 && (
                  <th className="num">{byDelta === undefined ? "change" : shortName(byDelta)}</th>
                )}
                {isTauri && waystones.length === 0 && <th className="vs-build" />}
              </tr>
            </thead>
            <tbody>
              {tableRows.map(({ listing, score }) => {
                const diff = diffs[listing.id];
                const { unit, converted } = listingPrice(listing, market);
                return (
                  <Fragment key={listing.id}>
                    <tr
                      className={`listing rarity-${listing.rarity}`}
                      onClick={() =>
                        setOpened((current) => {
                          const next = new Set(current);
                          if (next.has(listing.id)) next.delete(listing.id);
                          else next.add(listing.id);
                          return next;
                        })
                      }
                      title={opened.has(listing.id) ? "hide the mods" : "show the mods"}
                    >
                      <td className="num accent">
                        {listing.price ? `${listing.price.amount} ${listing.price.currency}` : "-"}
                        {unit !== undefined && (
                          <span className="hint each">{shortAmount(unit.each)} each</span>
                        )}
                        {/* GGG's exchange rates are stale, so a vaal price can look cheapest. */}
                        {converted !== undefined && (
                          <span className="hint converted">
                            ≈ {shortAmount(converted.amount)} {converted.unit}
                          </span>
                        )}
                      </td>
                      <td>
                        <span className="row">
                          {listing.icon === undefined ? (
                            <span className="icon fallback">
                              {listing.rarity.slice(0, 1).toUpperCase()}
                            </span>
                          ) : (
                            <img className="icon" src={listing.icon} alt="" loading="lazy" />
                          )}
                          <span className="truncate">{listing.itemName || listing.baseType}</span>
                          {listing.corrupted && <span className="chip warn">corrupted</span>}
                        </span>
                      </td>
                      <td className="num dim">{listing.ilvl ?? "-"}</td>
                      <td className="dim truncate">
                        {listing.seller === undefined ? "-" : <CopyName seller={listing.seller} />}
                      </td>
                      {isTauri && score !== undefined && (
                        <td className={`num danger-${score.level}`}>
                          {score.level} <span className="dim">+{modWeight(score)}</span>
                        </td>
                      )}
                      {isTauri && score === undefined && (
                        <td className="num">
                          <DeltaCell diff={diff} byDelta={byDelta} />
                        </td>
                      )}
                      {isTauri && score === undefined && (
                        <td>
                          {/* What this exact item does to the loaded build. */}
                          <button
                            className="linklike listing-compare"
                            disabled={diff?.pending === true}
                            onClick={(event) => {
                              // The row toggles the mods, so the button must not bubble.
                              event.stopPropagation();
                              toggleDiff(listing.itemText, listing.id);
                            }}
                          >
                            {diff?.pending === true
                              ? "comparing…"
                              : diff === undefined
                                ? "vs build"
                                : "clear"}
                          </button>
                        </td>
                      )}
                    </tr>
                    {/* Stays under the row, so several can be compared at once. */}
                    {opened.has(listing.id) && (
                      <tr className="listing-detail">
                        <td colSpan={isTauri ? (waystones.length > 0 ? 5 : 6) : 4}>
                          {opened.has(listing.id) && <ListingDetail listing={listing} />}
                          {diff?.error !== undefined && <p className="error">{diff.error}</p>}
                          {diff?.result !== undefined && <DiffTable diff={diff.result} />}
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
          <LoadMore />
        </section>
      )}
    </div>
  );
}
