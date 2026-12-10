import { useEffect, useMemo, useState } from "react";
import type { ConfigSection, ConfigVar, EngineStats as Sheet } from "../../../src/core/pob/types";
import { engine } from "../../lib/ipc";
import { saveLiveBuild } from "../../store/planner";

/** Options come from the engine, so PoB's list is never duplicated here. */
export function ConfigTab({ onStats }: { onStats?: (stats: Sheet) => void }) {
  const [sections, setSections] = useState<ConfigSection[]>([]);
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();

  useEffect(() => {
    let cancelled = false;
    void engine
      .config()
      .then((data) => {
        if (!cancelled) setSections(data.sections);
      })
      .catch((err: Error) => {
        if (!cancelled) setError(err.message);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const set = (key: string, value: string | number | boolean) => {
    setBusy(true);
    setError(undefined);
    void engine
      .setConfigVar(key, value)
      .then(async (result) => {
        onStats?.(result.stats);
        // Part of the build, not a view setting.
        await saveLiveBuild();
        // Re-read, the engine may coerce the value.
        return engine.config();
      })
      .then((data) => setSections(data.sections))
      .catch((err: Error) => setError(err.message))
      .finally(() => setBusy(false));
  };

  // What is set, plus search matches. PoB's 560 options at once is a wall of boxes.
  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return sections
      .map((section) => ({
        name: section.name,
        vars: section.vars.filter(
          (v) =>
            (v.value !== null && v.value !== v.default) ||
            (needle !== "" && v.label.toLowerCase().includes(needle)),
        ),
      }))
      .filter((section) => section.vars.length > 0);
  }, [sections, query]);

  if (error && sections.length === 0) return <p className="error">{error}</p>;
  if (sections.length === 0) return <p className="hint">loading config…</p>;

  const shown = filtered.reduce((n, section) => n + section.vars.length, 0);

  return (
    <div className="stack">
      <div className="toolbar">
        <span className="label">{shown} options in effect</span>
        <input
          value={query}
          placeholder="search config options"
          onChange={(e) => setQuery(e.target.value)}
          spellCheck={false}
        />
      </div>
      {error && <p className="error">{error}</p>}
      {filtered.length === 0 && (
        <section className="card empty">
          <p className="hint">nothing set</p>
        </section>
      )}

      {filtered.map((section) => (
        <section key={section.name} className="card">
          <div className="config-section">
            <h3>{section.name}</h3>
            {section.vars.map((variable) => (
              <ConfigRow key={variable.var} variable={variable} busy={busy} onChange={set} />
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}

function ConfigRow({
  variable,
  busy,
  onChange,
}: {
  variable: ConfigVar;
  busy: boolean;
  onChange: (key: string, value: string | number | boolean) => void;
}) {
  const current = variable.value ?? variable.default;
  return (
    <label className={variable.conditional ? "config-row conditional" : "config-row"}>
      <span className="config-label">{variable.label}</span>
      {variable.type === "check" ? (
        <input
          type="checkbox"
          checked={current === true}
          disabled={busy}
          onChange={(e) => onChange(variable.var, e.target.checked)}
        />
      ) : variable.type === "list" ? (
        <select
          value={String(current)}
          disabled={busy}
          onChange={(e) => onChange(variable.var, e.target.value)}
        >
          {(variable.choices ?? []).map((choice) => (
            <option key={String(choice.val)} value={String(choice.val)}>
              {choice.label}
            </option>
          ))}
        </select>
      ) : variable.type === "text" ? (
        <input
          defaultValue={String(current)}
          disabled={busy}
          onBlur={(e) => {
            if (e.target.value !== String(current)) onChange(variable.var, e.target.value);
          }}
        />
      ) : (
        <input
          type="number"
          defaultValue={String(current)}
          disabled={busy}
          onBlur={(e) => {
            const value = Number(e.target.value);
            if (Number.isFinite(value) && value !== current) onChange(variable.var, value);
          }}
        />
      )}
    </label>
  );
}
