import { useEffect, useMemo, useState } from "react";
import { saveLiveBuild } from "../../store/planner";
import type { EngineStats as Sheet, GemInfo, SkillsData } from "../../../src/core/pob/types";
import { engine } from "../../lib/ipc";
import { StatSheet } from "./StatSheet";

/** PoB owns gem data and validation, so the only local state is the add input. */
export function SkillsTab({ onStats }: { onStats?: (stats: Sheet) => void }) {
  const [skills, setSkills] = useState<SkillsData | undefined>(undefined);
  const [gems, setGems] = useState<GemInfo[]>([]);
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>(undefined);

  useEffect(() => {
    let cancelled = false;
    void Promise.all([engine.skills(), engine.gems()])
      .then(([data, catalogue]) => {
        if (cancelled) return;
        setSkills(data);
        setGems(catalogue);
        onStats?.(data.stats);
      })
      .catch((err: Error) => {
        if (!cancelled) setError(err.message);
      });
    return () => {
      cancelled = true;
    };
  }, [onStats]);

  const apply = (action: () => Promise<SkillsData>) => {
    setBusy(true);
    setError(undefined);
    void action()
      .then(async (data) => {
        setSkills(data);
        onStats?.(data.stats);
        await saveLiveBuild();
      })
      .catch((err: Error) => setError(err.message))
      .finally(() => setBusy(false));
  };

  /** `Fireball + Controlled Destruction`, or just `Fireball`. */
  const addLink = () => {
    const names = query
      .split("+")
      .map((name) => name.trim())
      .filter((name) => name !== "");
    if (names.length === 0) return;
    setQuery("");
    apply(() => engine.addSkillGroup(names));
  };

  const byName = useMemo(() => new Map(gems.map((gem) => [gem.name, gem])), [gems]);
  const suggestions = useMemo(() => {
    const needle = query.split("+").pop()?.trim().toLowerCase() ?? "";
    if (needle.length < 2) return [];
    return gems.filter((gem) => gem.name.toLowerCase().includes(needle)).slice(0, 6);
  }, [gems, query]);

  if (error) return <p className="error">{error}</p>;
  if (!skills) return <p className="hint">loading gems…</p>;

  return (
    <section className="skills-panel">
      <div className="row">
        <input
          className="grow"
          value={query}
          placeholder="fireball + controlled destruction, a skill first"
          disabled={busy}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") addLink();
          }}
          list="gem-names"
          spellCheck={false}
        />
        <datalist id="gem-names">
          {suggestions.map((gem) => (
            <option key={gem.id} value={gem.name}>
              {gem.support ? "support" : "skill"} · level {gem.level}
            </option>
          ))}
        </datalist>
        <button onClick={addLink} disabled={busy || query.trim() === ""}>
          add link
        </button>
      </div>

      {skills.groups.length === 0 && <p className="hint">no skill groups yet, add one above</p>}

      <ul className="skill-groups">
        {skills.groups.map((group) => (
          <li key={group.index} className={group.main ? "skill-group main" : "skill-group"}>
            <div className="skill-group-head">
              <input
                type="checkbox"
                checked={group.enabled}
                disabled={busy}
                title="PoB ignores a disabled group's gems"
                onChange={(event) =>
                  apply(() => engine.setGroupEnabled(group.index, event.target.checked))
                }
              />
              <input
                className="skill-group-name"
                defaultValue={group.label}
                placeholder="group name"
                spellCheck={false}
                disabled={busy}
                onBlur={(event) => {
                  const label = event.target.value;
                  if (label !== group.label)
                    apply(() => engine.renameSkillGroup(group.index, label));
                }}
              />
              <button
                className="linklike"
                disabled={busy || group.main}
                onClick={() => apply(() => engine.setSkillGroup(group.index))}
                title="make this the group the damage numbers describe"
              >
                {group.main ? "▶ main" : "set main"}
              </button>
              <button
                className="linklike danger"
                disabled={busy}
                onClick={() => apply(() => engine.removeSkillGroup(group.index))}
              >
                remove
              </button>
            </div>
            <ul className="gem-list">
              {group.gems.map((gem, index) => {
                const info = byName.get(gem.name);
                const max = Math.max(info?.level ?? 20, 20);
                return (
                  <li key={`${gem.gemId}-${index}`} className={gem.support ? "gem support" : "gem"}>
                    <span className="gem-name">{gem.name}</span>
                    <label className="gem-level muted">
                      lv
                      <input
                        type="number"
                        min={1}
                        max={max}
                        defaultValue={gem.level}
                        disabled={busy}
                        onBlur={(event) => {
                          const level = Number(event.target.value);
                          if (level !== gem.level) {
                            apply(() => engine.setGemLevel(group.index, index + 1, level));
                          }
                        }}
                      />
                    </label>
                    <label className="gem-level muted" title="quality">
                      q
                      <input
                        type="number"
                        min={0}
                        max={40}
                        defaultValue={gem.quality}
                        disabled={busy}
                        onBlur={(event) => {
                          const quality = Number(event.target.value);
                          if (quality !== gem.quality) {
                            apply(() => engine.setGemQuality(group.index, index + 1, quality));
                          }
                        }}
                      />
                    </label>
                  </li>
                );
              })}
            </ul>
          </li>
        ))}
      </ul>

      <StatSheet stats={skills.stats} />
    </section>
  );
}
