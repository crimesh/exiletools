import { useState } from "react";
import { ConfirmButton } from "../../components/ConfirmButton";
import { Spark } from "../economy/display";
import { useHistory, type HistoryEntry } from "../../store/history";
import { usePriceCheck } from "../../store/pricecheck";

type Sort = "dateDesc" | "dateAsc" | "nameAsc" | "nameDesc" | "resultsDesc";

const SORTS: Record<Sort, (a: HistoryEntry, b: HistoryEntry) => number> = {
  dateDesc: (a, b) => b.checkedAt.localeCompare(a.checkedAt),
  dateAsc: (a, b) => a.checkedAt.localeCompare(b.checkedAt),
  nameAsc: (a, b) => a.label.localeCompare(b.label),
  nameDesc: (a, b) => b.label.localeCompare(a.label),
  resultsDesc: (a, b) => b.total - a.total,
};

/** Past checks. Opening one drops its text back into the price check tab. */
export function HistoryScreen({ onOpen }: { onOpen: () => void }) {
  const { entries, rename, toggleFavorite, remove, clear } = useHistory();
  const setText = usePriceCheck((s) => s.setText);
  const [tab, setTab] = useState<"recent" | "favourites">("recent");
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<Sort>("dateDesc");
  const [renaming, setRenaming] = useState<string | undefined>();
  const [draft, setDraft] = useState("");

  const shown = entries
    .filter((entry) => (tab === "favourites" ? entry.favorite : true))
    .filter(
      (entry) =>
        query.trim() === "" || entry.label.toLowerCase().includes(query.trim().toLowerCase()),
    )
    .sort(SORTS[sort]);

  function open(entry: HistoryEntry) {
    setText(entry.text);
    onOpen();
  }

  return (
    <div className="stack">
      <div className="toolbar">
        <div className="tabs">
          <button
            className={tab === "recent" ? "tab active" : "tab"}
            onClick={() => setTab("recent")}
          >
            recent {entries.length}
          </button>
          <button
            className={tab === "favourites" ? "tab active" : "tab"}
            onClick={() => setTab("favourites")}
          >
            favourites {entries.filter((e) => e.favorite).length}
          </button>
        </div>
        <input
          value={query}
          placeholder="search"
          onChange={(e) => setQuery(e.target.value)}
          spellCheck={false}
        />
        <select value={sort} onChange={(e) => setSort(e.target.value as Sort)}>
          <option value="dateDesc">newest</option>
          <option value="dateAsc">oldest</option>
          <option value="nameAsc">name a-z</option>
          <option value="nameDesc">name z-a</option>
          <option value="resultsDesc">most listings</option>
        </select>
        {entries.length > 0 && (
          <ConfirmButton
            className="linklike danger"
            question="delete all of them?"
            onConfirm={clear}
          >
            clear all
          </ConfirmButton>
        )}
      </div>

      {shown.length === 0 ? (
        <section className="card empty">
          <p className="muted">
            {tab === "favourites"
              ? "nothing favourited yet"
              : "no checks yet, press the hotkey on an item"}
          </p>
        </section>
      ) : (
        <section className="card">
          <ul className="history">
            {shown.map((entry) => (
              <li key={entry.id}>
                {renaming === entry.id ? (
                  <>
                    <input
                      autoFocus
                      value={draft}
                      onChange={(e) => setDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          rename(entry.id, draft.trim() || entry.label);
                          setRenaming(undefined);
                        }
                        if (e.key === "Escape") setRenaming(undefined);
                      }}
                    />
                    <button
                      onClick={() => {
                        rename(entry.id, draft.trim() || entry.label);
                        setRenaming(undefined);
                      }}
                    >
                      save
                    </button>
                  </>
                ) : (
                  <button className="history-open" onClick={() => open(entry)}>
                    <span className="history-label">{entry.label}</span>
                    <span className="hint">
                      {entry.total} listing{entry.total === 1 ? "" : "s"} · {entry.league} ·{" "}
                      {shortDate(entry.checkedAt)}
                      {/* A flat line says nothing the count does not. */}
                      {moved(entry) && (
                        <span className="history-trend">
                          <Spark points={trend(entry).map((price) => ({ price }))} />
                        </span>
                      )}
                    </span>
                  </button>
                )}
                <button
                  className={entry.favorite ? "star on" : "star"}
                  title={entry.favorite ? "remove favourite" : "favourite"}
                  onClick={() => toggleFavorite(entry.id)}
                >
                  ★
                </button>
                <button
                  className="linklike"
                  onClick={() => {
                    setRenaming(entry.id);
                    setDraft(entry.label);
                  }}
                >
                  rename
                </button>
                <button className="linklike danger" onClick={() => remove(entry.id)}>
                  delete
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

/** The prices this item has been checked at, oldest first, this check's total included. */
export function trend(entry: HistoryEntry): number[] {
  return [...(entry.prices ?? []).map((point) => point.total), entry.total];
}

/** A flat line says nothing the count does not: three points, a real change. */
export function moved(entry: HistoryEntry): boolean {
  const points = trend(entry);
  return points.length >= 3 && new Set(points).size > 1;
}

function shortDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "-";
  return (
    date.toLocaleDateString(undefined, { month: "short", day: "numeric" }) +
    " " +
    date.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })
  );
}
