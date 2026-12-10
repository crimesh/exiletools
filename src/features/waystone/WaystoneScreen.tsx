import { useEffect, useMemo, useState } from "react";
import type { Severity } from "../../../src/core/data";
import { useWaystones } from "../../store/waystone";
import { readWaystone } from "../../lib/waystone";

/** A pasted waystone, scored. Same scorer the price check uses, without the search. */
export function WaystoneScreen() {
  const { profiles, active, pick, save, remove } = useWaystones();
  const [text, setText] = useState("");
  /** Unsaved choices for this check, on top of the picked profile. */
  const [draft, setDraft] = useState<Record<string, Severity>>({});

  // A pick loads its profile: a second one must not stack two sets of overrides.
  const stored = profiles.find((profile) => profile.id === active)?.overrides;
  useEffect(() => setDraft(stored ?? {}), [stored]);

  const scored = useMemo(
    () => readWaystone(text, { overrides: draft, loose: true }),
    [text, draft],
  );
  // Offline by design: a trade link is a price check, which scores its own rows.
  const link = /^https?:\/\//i.test(text.trim());

  return (
    <div className="stack">
      <section className="card">
        <div className="card-head">
          <h2>waystone</h2>
          <div className="row">
            <select
              value={active ?? ""}
              onChange={(event) => pick(event.target.value || undefined)}
            >
              <option value="">no profile</option>
              {profiles.map((profile) => (
                <option key={profile.id} value={profile.id}>
                  {profile.name}
                </option>
              ))}
            </select>
            <button
              disabled={Object.keys(draft).length === 0}
              onClick={() => {
                const name = prompt("profile name")?.trim();
                if (name) save(name, draft);
              }}
            >
              save as profile
            </button>
            {active !== undefined && (
              <button className="linklike danger" onClick={() => remove(active)}>
                delete profile
              </button>
            )}
          </div>
        </div>
        <textarea
          className="code-input"
          value={text}
          placeholder="paste a waystone, or just its mod lines"
          onChange={(event) => setText(event.target.value)}
          spellCheck={false}
        />
        <p className="hint after">
          a profile keeps one good, warn or deadly choice per mod, the tier comes from the item
        </p>
      </section>

      {link && (
        <p className="hint">
          a trade link is for the price check, this screen scores what you paste
        </p>
      )}

      {text.trim() !== "" && !link && scored === undefined && (
        <p className="hint">nothing to score, no tier and no mod lines in this text</p>
      )}

      {scored !== undefined && !link && (
        <section className={`card danger-block danger-${scored.level}`}>
          <div className="card-head">
            <h2>
              {scored.level}{" "}
              <span className="muted">
                tier {scored.tier || "?"} · score {scored.score}
              </span>
            </h2>
          </div>
          <ul className="waystone-mods">
            {scored.findings.map((finding) => (
              <li key={finding.key + finding.text}>
                <span className="waystone-text">{finding.text}</span>
                <span className="muted waystone-reason">{finding.reason}</span>
                <select
                  value={draft[finding.key] ?? ""}
                  onChange={(event) => {
                    // Back to auto is the absence of a choice, not a blank one.
                    const next = { ...draft };
                    if (event.target.value === "") delete next[finding.key];
                    else next[finding.key] = event.target.value as Severity;
                    setDraft(next);
                  }}
                >
                  <option value="">auto · {finding.weight}</option>
                  <option value="good">good</option>
                  <option value="warn">warn</option>
                  <option value="deadly">deadly</option>
                </select>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
