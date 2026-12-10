import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import {
  PhysicalPosition,
  LogicalSize,
  currentMonitor,
  getCurrentWindow,
} from "@tauri-apps/api/window";
import { listen } from "@tauri-apps/api/event";
import { invoke } from "@tauri-apps/api/core";
import type { Listing, QueryFilter } from "../../../src/core/trade";
import { defaultContext, parseItemText, searchPageUrl } from "../../../src/core/trade";
import { isTauri, openExternal, copyText } from "../../lib/env";
import { isTyping } from "../../lib/keys";
import { Budget } from "../../components/Budget";
import { usePriceCheck } from "../../store/pricecheck";
import { useSettings } from "../../store/settings";
import { useHistory } from "../../store/history";
import {
  client,
  clipboardSearchOptions,
  planQuery,
  searchClipboard,
  searchUrlTarget,
  shortAmount,
} from "../../lib/trade";
import { CopyName } from "./CopyName";
import { DiffTable } from "./DiffTable";
import { useBuildDiffs, type RowDiff } from "../../store/diffs";
import { useBuildName, useSavedBuild } from "../../store/planner";
import { ListingDetail } from "./ListingDetail";
import { FilterBlock } from "./FilterBlock";
import { Spread } from "./Spread";
import { LoadMore } from "./LoadMore";
import { DeltaCell, DiffControls, listingPrice } from "./DeltaCell";
import { orderByDelta } from "../../lib/compare";
import { shownLeague } from "../../lib/league";
import type { MarketData } from "../../lib/market";
import { useMarket } from "../../hooks/useMarket";
import { readWaystone } from "../../lib/waystone";
import { useWaystones } from "../../store/waystone";
import { CurrencyPanel, currencyItem } from "./CurrencyPanel";

/** A mod, its tier chip and two bounds, no truncation. Mirrors `overlay.rs`'s `WIDTH`. */
const WIDTH = 520;

/** A listing id is the trade site's, so it is not safe as an element id on its own. */
function rowId(id: string): string {
  return `overlay-row-${id.replace(/[^\w-]/g, "")}`;
}

/** The price check over the game. Same settings store as the full screen. */
export function Overlay() {
  const {
    rawText,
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
    start,
    succeed,
    fail,
    forget,
  } = usePriceCheck();
  const league = useSettings((s) => s.league);
  // Faded so the game reads through it. The setting lives in the main window's store.
  const opacity = useSettings((s) => s.overlayOpacity);
  const addToHistory = useHistory((s) => s.add);
  /** Two items can be read side by side. */
  const [opened, setOpened] = useState<ReadonlySet<string>>(new Set());
  /** Kept after the row closes, so two listings can be compared. */
  const { diffs, toggle: toggleDiff, compareAll, clear: clearDiffs } = useBuildDiffs();
  // The same persisted store the main window writes, so a build imported there is named here.
  const buildName = useBuildName();
  // For the converted figure beside each price. The main window may have cached it already.
  const { data: market } = useMarket();
  /** A stat to order the rows by, set when a row is compared. */
  const [byDelta, setByDelta] = useState<string | undefined>(undefined);
  /** Which row the arrow keys are on. The mouse is the expensive input over the game. */
  const [selected, setSelected] = useState(0);
  const measured = listings.filter((listing) => diffs[listing.id]?.result !== undefined).length;
  // A row with no diff sorts last, not as a zero.
  const ordered = useMemo(
    () => (byDelta === undefined ? listings : orderByDelta(listings, diffs, byDelta)),
    [listings, diffs, byDelta],
  );
  // A saved profile overrides the table, the same one the waystone screen applies.
  const waystoneOverrides = useWaystones(
    (s) => s.profiles.find((profile) => profile.id === s.active)?.overrides,
  );
  // A waystone is an item, so the same paste can carry a danger score.
  const danger = readWaystone(
    rawText,
    waystoneOverrides === undefined ? {} : { overrides: waystoneOverrides },
  );
  const box = useRef<HTMLDivElement>(null);
  /** Newest search wins over one still in flight. */
  const runId = useRef(0);
  /** What the rows on screen were built from, so the button can say they are stale. */
  const searched = useRef<{ text: string; asked: string } | undefined>(undefined);
  /** The text a search is running for, set before the first await so a second caller waits. */
  const inFlight = useRef<string | undefined>(undefined);
  const busy = state === "parsing" || state === "searching";
  const shown = shownLeague(rawText, league, state, foundLeague);
  // A line that matched nothing is still shown, it explains the missing mod.
  const candidates = plan?.candidates ?? [];
  const overLimit = plan?.skipped.filter((skip) => skip.reason === "over-limit").length ?? 0;
  const properties = plan?.properties ?? [];
  const summed = plan?.pseudo;
  // Clamped, not reset: comparing a row rebuilds the list and must not move the cursor.
  const cursor = Math.min(selected, Math.max(ordered.length - 1, 0));
  const selectedRow = ordered[cursor];

  // Each webview has its own store, so the overlay listens for the hotkey itself.
  useEffect(() => {
    if (!isTauri) return;
    let unlisten: (() => void) | undefined;
    void listen<string>("price-check", (event) =>
      usePriceCheck.getState().setText(event.payload),
    ).then((fn) => (unlisten = fn));
    // The window is created on the first hotkey press, so that press fired before this code
    // existed. Ask for it once, then rely on the listener.
    void invoke<string | null>("last_price_check").then((text) => {
      if (text !== null && usePriceCheck.getState().rawText === "")
        usePriceCheck.getState().setText(text);
    });
    return () => unlisten?.();
  }, []);

  // Any other window taking focus means the user moved on, the overlay is in the way.
  useEffect(() => {
    if (!isTauri) return;
    const unlisten = listen<string>("window-focus", (event) => {
      if (event.payload !== "overlay") close();
    });
    return () => {
      void unlisten.then((fn) => fn());
    };
  }, []);

  useEffect(() => {
    // Escape closes like the ×, the rest move and act on the selected row. The overlay never
    // takes focus, so none of it fires until the user clicks into it.
    const onKey = (event: KeyboardEvent) => {
      // A bound in the filter block is typed into, its keys are its own.
      if (isTyping(event.target)) return;
      switch (event.key) {
        case "Escape":
          close();
          return;
        case "ArrowDown":
          event.preventDefault();
          setSelected(Math.min(cursor + 1, ordered.length - 1));
          return;
        case "ArrowUp":
          event.preventDefault();
          setSelected(Math.max(cursor - 1, 0));
          return;
        case "Enter":
          // A focused button owns its own Enter, the row must not open under it.
          if ((event.target as { tagName?: string } | null)?.tagName === "BUTTON") return;
          event.preventDefault();
          if (selectedRow !== undefined) toggleRow(selectedRow.id);
          return;
        default:
          break;
      }
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      // Every row compared at once, as the button above the list does.
      if (event.key === "v" && listings.length > 0) {
        event.preventDefault();
        compareAll(listings.map((listing) => ({ id: listing.id, itemText: listing.itemText })));
        return;
      }
      // The same search on the trade site.
      if (event.key === "t" && queryId !== undefined && shown !== undefined) {
        event.preventDefault();
        void openExternal(searchPageUrl(defaultContext(), shown, queryId));
        return;
      }
      // The seller's name is the only thing on the row worth carrying into the game.
      if (event.key === "c" && selectedRow?.seller !== undefined) {
        event.preventDefault();
        void copyText(selectedRow.seller);
        return;
      }
      // A digit toggles the filter at that position, the same order they are listed in.
      const digit = Number(event.key);
      const candidate = Number.isInteger(digit) && digit > 0 ? candidates[digit - 1] : undefined;
      if (candidate !== undefined) {
        event.preventDefault();
        toggle(candidate.line);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // `off` is in the list because `toggle` copies it: a stale copy would drop an exclusion.
  }, [cursor, ordered, candidates, off, listings, queryId, shown]);

  // A row the keys moved to can be under the fold, the window scrolls itself.
  useEffect(() => {
    const row = ordered[cursor];
    if (row === undefined) return;
    document.getElementById(rowId(row.id))?.scrollIntoView({ block: "nearest" });
  }, [cursor, ordered]);

  // The label comes from another window's localStorage, and neither `storage` nor the
  // overlay's own hydration fires everywhere, so both re-read.
  useEffect(() => {
    const reread = () => {
      void useSavedBuild.persist.rehydrate();
      void useSettings.persist.rehydrate();
    };
    const onStorage = (event: StorageEvent) => {
      if (event.key === "exiletools.builds" || event.key === "exiletools.settings") reread();
    };
    // The window is hidden between presses and reused, so this is the usual way it catches up.
    const onShow = () => {
      if (document.visibilityState === "visible") reread();
    };
    window.addEventListener("storage", onStorage);
    document.addEventListener("visibilitychange", onShow);
    return () => {
      window.removeEventListener("storage", onStorage);
      document.removeEventListener("visibilitychange", onShow);
    };
  }, []);

  // A new paste closes every opened listing and drops the old rows, nothing has searched them.
  useEffect(() => {
    forget();
    setOpened(new Set());
    // The old deltas were measured against the old item.
    setByDelta(undefined);
    setSelected(0);
    clearDiffs();
  }, [rawText]);

  // A URL is a search, not an item: it carries its own league and filters. A boolean, since
  // the object is new every render.
  const isSearchUrl = searchUrlTarget(rawText) !== undefined;
  // A currency has a rate, not a listing. Memoised on the text: it parses, so a fresh
  // object every render would re-fire the effect that answers it.
  const currency = useMemo(() => currencyItem(rawText), [rawText]);
  // Built here, not searched: the filters must be editable before a slot is spent. The stat
  // index is static data, cached for an hour, and free.
  useEffect(() => {
    if (rawText.trim() === "" || currency !== undefined || isSearchUrl) return;
    let live = true;
    void client
      .statIndex()
      .then((index) => {
        if (!live) return;
        const parsed = parseItemText(rawText);
        planned(planQuery(parsed, index, clipboardSearchOptions()));
      })
      // A failed parse or a failed fetch leaves the plan as it was, the button still reports why.
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [rawText, currency, isSearchUrl, planned]);

  // Answered by the exchange snapshot in memory: no slot, no click. Must run after the
  // clear above, which comes first.
  useEffect(() => {
    if (currency !== undefined) succeed({ item: currency, listings: [], total: 0 });
  }, [currency]);

  // What the rows on screen answer. A change makes them stale, it never searches.
  const asked = JSON.stringify([
    rawText,
    Array.from(off).toSorted(),
    pick,
    bounds,
    Array.from(propsOff).toSorted(),
  ]);
  // Not searched yet: the overlay opens on the item the hotkey copied, which waits for the click.
  const stale = searched.current?.text !== rawText || searched.current.asked !== asked;

  /** The one search. Every call costs a rate-limit slot, so nothing calls it on a keystroke. */
  async function run() {
    // The exchange answers a currency, and its snapshot has a league of its own.
    if (currency !== undefined) {
      succeed({ item: currency, listings: [], total: 0 });
      return;
    }
    if (!isSearchUrl && league === undefined) {
      fail("pick a league in the main window");
      return;
    }
    const mine = ++runId.current;
    inFlight.current = rawText;
    start();
    try {
      const result = await searchClipboard(rawText, league, clipboardSearchOptions());
      if (runId.current !== mine) return;
      searched.current = { text: rawText, asked };
      // Shared history, so a check here re-opens in the main screen. A URL's only label is its
      // decoded name.
      addToHistory({
        text: rawText,
        league: result.league,
        total: result.total,
        ...(result.item === undefined ? { label: result.label } : {}),
      });
      succeed({
        item: result.item,
        plan: result.plan,
        // The whole page, so the spread matches the main window's. Only the rows are capped.
        listings: result.listings,
        ids: result.ids,
        total: result.total,
        league: result.league,
        queryId: result.queryId,
      });
    } catch (err) {
      if (runId.current !== mine) return;
      fail(err instanceof Error ? err.message : String(err));
    } finally {
      if (runId.current === mine) inFlight.current = undefined;
    }
  }

  // After the first search of a text, a filter change searches again on its own: clicking ten
  // mods one at a time is what this window exists to avoid. A new text is never automatic.
  useEffect(() => {
    const done = searched.current;
    if (done === undefined || done.text !== rawText || done.asked === asked) return;
    // A URL carries its own filters, and a currency never searches at all.
    if (isSearchUrl || currency !== undefined) return;
    const timer = setTimeout(() => void run(), 300);
    return () => clearTimeout(timer);
    // The switches only: a new text waits for the button, and `run` reads the rest when it fires.
  }, [off, pick, bounds, propsOff]);

  // A URL needs no button: its query and filters travel inside it.
  useEffect(() => {
    if (!isSearchUrl) return;
    if (searched.current?.text === rawText || inFlight.current === rawText) return;
    void run();
    // The text is the whole input here, and `run` reads the rest of the state when it fires.
  }, [rawText, isSearchUrl]);

  // Not resizable, so the window follows the content. The first frame is a guess.
  useLayoutEffect(() => {
    if (!isTauri || box.current === null) return;
    const ro = new ResizeObserver(([entry]) => {
      // Capped to the screen, `body.is-overlay` scrolls when the content is taller.
      // `scrollHeight` is the floor: a wrapped footer makes the box measure short.
      const height = Math.min(
        Math.max(Math.ceil(entry?.contentRect.height ?? 0), document.documentElement.scrollHeight) +
          2,
        window.screen.availHeight - 80,
      );
      // Nothing to show: an empty window stays on top of the game as a black box.
      if (height === 0) {
        void getCurrentWindow().hide();
        return;
      }
      const win = getCurrentWindow();
      void win.setSize(new LogicalSize(WIDTH, height)).then(keepOnScreen);
    });
    ro.observe(box.current);
    return () => ro.disconnect();
  }, []);

  /** A cursor near the bottom edge would push the last rows off screen. */
  async function keepOnScreen(): Promise<void> {
    const win = getCurrentWindow();
    const [position, size, monitor] = await Promise.all([
      win.outerPosition(),
      win.outerSize(),
      currentMonitor(),
    ]);
    if (monitor === null) return;
    // Physical pixels on both sides, which is what a window position and monitor bounds are.
    const x = Math.max(
      monitor.position.x,
      Math.min(position.x, monitor.position.x + monitor.size.width - size.width),
    );
    const y = Math.max(
      monitor.position.y,
      Math.min(position.y, monitor.position.y + monitor.size.height - size.height),
    );
    if (x !== position.x || y !== position.y) void win.setPosition(new PhysicalPosition(x, y));
  }

  function close() {
    if (isTauri) void getCurrentWindow().hide();
  }

  function toggleRow(id: string) {
    setOpened((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggle(line: string) {
    const next = new Set(off);
    if (next.has(line)) next.delete(line);
    else next.add(line);
    setOff(next);
  }

  function cycle(candidate: QueryFilter) {
    setPick({ ...pick, [candidate.line]: (candidate.pick + 1) % candidate.filters.length });
  }

  return (
    // The alpha rides as a custom property, so the panel's colour stays in the stylesheet.
    <div
      className="overlay"
      ref={box}
      data-tauri-drag-region
      style={{ "--overlay-alpha": opacity } as CSSProperties}
    >
      <header className="overlay-head" data-tauri-drag-region>
        <span className="overlay-title truncate" data-tauri-drag-region>
          {item === undefined
            ? isSearchUrl
              ? "trade search"
              : "price check"
            : item.name === undefined || item.name === item.baseType
              ? item.baseType
              : `${item.name} · ${item.baseType}`}
        </span>
        {/* Pushed right, away from a long title. */}
        <span className="overlay-head-right">
          {shown !== undefined && <span className="hint">{shown}</span>}
          <button className="overlay-x" aria-label="close" onClick={close}>
            ×
          </button>
        </span>
      </header>

      {error && <p className="error">{error}</p>}

      {/* The same score the waystone screen gives, one line of it. */}
      {danger && (
        <p className={`overlay-danger danger-${danger.level}`}>
          <strong>{danger.level}</strong> <span className="dim">· score {danger.score}</span>
          {danger.findings.length > 0 && <span className="dim"> · {danger.findings[0]?.text}</span>}
        </p>
      )}

      {currency !== undefined && <CurrencyPanel item={currency} />}

      {listings.length > 0 && (
        <div className="overlay-summary">
          <span className="overlay-price">
            {listings[0]?.price === undefined
              ? "-"
              : `${listings[0].price.amount} ${listings[0].price.currency}`}
          </span>
          <span className="hint">cheapest · {total} listed</span>
          <Budget />
          {/* Off to the right: counts and price are dimmed readings, this is the one thing to
              press. */}
          {queryId !== undefined && shown !== undefined && (
            <button
              className="linklike overlay-trade"
              title="t"
              onClick={() => void openExternal(searchPageUrl(defaultContext(), shown, queryId))}
            >
              trade site
            </button>
          )}
        </div>
      )}

      {/* Filters first, the listings answer them. */}
      <FilterBlock
        rawText={rawText}
        candidates={candidates}
        properties={properties}
        off={off}
        bounds={bounds}
        propsOff={propsOff}
        onToggle={toggle}
        onCycle={cycle}
        onBound={setBounds}
        onPropsOff={setPropsOff}
      />

      {/* The one search, above its rows. Shown with no plan too, so a bad paste reports why. */}
      <button
        className={stale ? "overlay-search primary" : "overlay-search"}
        onClick={() => void run()}
        disabled={busy || rawText.trim() === ""}
        title={stale ? "search with the current filters" : "search again"}
      >
        {busy ? "searching…" : stale ? "search" : "search again"}
      </button>

      {listings.length > 0 && (
        <div className="overlay-controls">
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
              compareKey="v"
            />
          ) : (
            <span className="hint">cheapest first</span>
          )}
          <Spread listings={listings} />
        </div>
      )}

      {listings.length > 0 ? (
        <ul className="overlay-list">
          {ordered.map((listing, index) => (
            <OverlayListing
              key={listing.id}
              id={rowId(listing.id)}
              listing={listing}
              cheapest={index === 0}
              selected={index === cursor}
              open={opened.has(listing.id)}
              onToggle={() => toggleRow(listing.id)}
              diff={diffs[listing.id]}
              byDelta={byDelta}
              market={market}
              onCompare={() => toggleDiff(listing.itemText, listing.id)}
            />
          ))}
        </ul>
      ) : currency !== undefined ? null : (
        // Same words as the tab: nothing searched is not the same thing as nothing found.
        <p className="hint">
          {rawText.trim() === ""
            ? "no listings yet, copy an item in game"
            : busy
              ? `searching ${league ?? ""}…`
              : stale
                ? "press search"
                : "no listings"}
        </p>
      )}

      <LoadMore />

      <footer className="overlay-foot">
        <span className="hint">
          {currency !== undefined
            ? "from the exchange snapshot"
            : isSearchUrl
              ? "from the trade site\u2019s own query"
              : plan === undefined
                ? // A failed search has no filters to click.
                  "nothing searched"
                : stale
                  ? // The plan shows before the search, so the count is what it would ask.
                    "not searched yet"
                  : overLimit > 0
                    ? `${overLimit} ${overLimit === 1 ? "mod" : "mods"} over the filter limit`
                    : relaxed
                      ? "no exact match, one mod made optional"
                      : summed !== undefined
                        ? `summed into ${summed.label}`
                        : "click a mod to exclude it"}
        </span>
      </footer>
    </div>
  );
}

function OverlayListing({
  id,
  listing,
  cheapest,
  selected,
  open,
  onToggle,
  diff,
  byDelta,
  market,
  onCompare,
}: {
  id: string;
  listing: Listing;
  cheapest: boolean;
  /** What the arrow keys are on, and what `enter` opens. */
  selected: boolean;
  open: boolean;
  onToggle: () => void;
  diff: RowDiff | undefined;
  byDelta: string | undefined;
  /** Absent until the economy snapshot loads, which hides the converted figure. */
  market: MarketData | undefined;
  onCompare: () => void;
}) {
  const comparing = diff?.pending === true;
  const { unit, converted } = listingPrice(listing, market);
  return (
    <li
      id={id}
      className={`overlay-listing rarity-${listing.rarity}${selected ? " selected" : ""}`}
    >
      <div className="overlay-row">
        <button
          className="overlay-row-main"
          onClick={onToggle}
          title={open ? "hide the item" : "show the item"}
        >
          <span className={cheapest ? "overlay-price-cell accent" : "overlay-price-cell"}>
            {listing.price === undefined
              ? "-"
              : `${listing.price.amount} ${listing.price.currency}`}
            {unit !== undefined && (
              <span className="hint each"> · {shortAmount(unit.each)} each</span>
            )}
            {/* GGG's exchange rates are stale, so a vaal price can read as cheapest. */}
            {converted !== undefined && (
              <span className="hint converted">
                ≈ {shortAmount(converted.amount)} {converted.unit}
              </span>
            )}
          </span>
          {/* Full text colour, like the price checker. Only price and seller are tinted. */}
          <span className="truncate overlay-item">{listing.itemName || listing.baseType}</span>
          {/* Bare number, the header names it */}
          <span className="hint overlay-ilvl" title="item level">
            {listing.ilvl ?? ""}
          </span>
        </button>
        {/* Seller column, as on the price checker */}
        {listing.seller !== undefined && (
          <CopyName seller={listing.seller} className="overlay-seller" label="seller" />
        )}
        {/* Last columns, as on the price checker */}
        {isTauri && (
          <span className="overlay-delta">
            <DeltaCell diff={diff} byDelta={byDelta} />
          </span>
        )}
        {isTauri && (
          <button
            className="linklike overlay-compare"
            onClick={onCompare}
            disabled={comparing}
            title="what this item does to the loaded build"
          >
            {comparing ? "…" : diff === undefined ? "vs build" : "hide"}
          </button>
        )}
      </div>
      {/* The diff table waits for the row to open */}
      {open && (
        <div className="overlay-detail">
          <ListingDetail listing={listing} />
          {diff?.error !== undefined && <p className="error">{diff.error}</p>}
          {diff?.result !== undefined && <DiffTable diff={diff.result} />}
        </div>
      )}
    </li>
  );
}
