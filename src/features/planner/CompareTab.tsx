import { useState } from "react";
import { importText } from "../../lib/buildsites";
import { compareBuilds, type StatDiff } from "../../lib/compare";
import { DiffRows } from "../price-check/DiffTable";

/** Paste a build, see what swapping it in does to the one loaded in items. Imports nothing back. */
export function CompareTab() {
  const [text, setText] = useState("");
  const [diffs, setDiffs] = useState<StatDiff[] | undefined>();
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();

  const compare = async () => {
    setBusy(true);
    setError(undefined);
    try {
      const result = await compareBuilds(await importText(text));
      setName(result.name);
      setDiffs(result.diffs);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="planner">
      <section className="card">
        <div className="card-head">
          <h2>compare</h2>
          <span className="hint">against the build loaded in items, load yours first</span>
        </div>
        <textarea
          className="code-input"
          rows={2}
          value={text}
          placeholder="PoB code, build XML, or a link from pobb.in / poe.ninja / maxroll / poe2db / pastebin / rentry"
          onChange={(e) => setText(e.target.value)}
          spellCheck={false}
        />
        <div className="after field">
          <button
            className="primary"
            onClick={() => void compare()}
            disabled={busy || text.trim() === ""}
          >
            compare
          </button>
          {error && <span className="error">{error}</span>}
        </div>
      </section>

      {diffs !== undefined && (
        <section className="card">
          <div className="card-head">
            <h2>{name}</h2>
          </div>
          {diffs.length === 0 ? (
            <p className="hint">no stat in the sheet moved</p>
          ) : (
            <table className="diff">
              <thead>
                <tr>
                  <th>stat</th>
                  <th className="num">mine</th>
                  <th className="num">theirs</th>
                  <th className="num">change</th>
                </tr>
              </thead>
              <tbody>
                <DiffRows rows={diffs} />
              </tbody>
            </table>
          )}
        </section>
      )}
    </section>
  );
}
