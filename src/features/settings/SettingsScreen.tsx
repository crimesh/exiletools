import { useState } from "react";
import { useSettings } from "../../store/settings";
import { ConfirmButton } from "../../components/ConfirmButton";
import { HotkeyField } from "../../components/HotkeyField";
import { useHistory } from "../../store/history";
import { exportFile, pickFile, restore } from "../../lib/backup";
import { isTauri } from "../../lib/env";
import { ALERTS, playAlert, readSoundFile } from "../../lib/alerts";

const SEARCH_DEFAULTS = [
  { key: "preselectBase", label: "base type" },
  { key: "preselectExplicit", label: "explicit mods" },
  { key: "preselectImplicit", label: "implicit mods" },
  { key: "preselectCrafted", label: "crafted mods" },
  { key: "preselectEnchant", label: "enchant mods" },
  { key: "preselectRune", label: "rune mods" },
] as const;

/** Trade status, local data and the price-check defaults. The league lives in the rail. */
export function SettingsScreen() {
  const {
    tradeStatus,
    setTradeStatus,
    searchDefaults,
    setSearchDefault,
    pseudo,
    setPseudo,
    levelUp,
    setLevelUp,
    death,
    setDeath,
    alertVolume,
    setAlertVolume,
    overlayOpacity,
    setOverlayOpacity,
    levelUpSound,
    setLevelUpSound,
    deathSound,
    setDeathSound,
  } = useSettings();
  const entries = useHistory((s) => s.entries);
  const clear = useHistory((s) => s.clear);
  const [said, setSaid] = useState<string | undefined>(undefined);
  const [error, setError] = useState<string | undefined>(undefined);

  function say(run: () => Promise<string>): void {
    setSaid(undefined);
    setError(undefined);
    run().then(setSaid, (err: unknown) =>
      setError(err instanceof Error ? err.message : String(err)),
    );
  }

  const exportBackup = () => say(async () => `wrote ${await exportFile()}`);

  /** The webview's own picker: no plugin, and the file never leaves this machine. */
  function pickAlert(id: (typeof ALERTS)[number]["id"]): void {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "audio/*,.ogg,.mp3,.wav";
    input.onchange = () => {
      const file = input.files?.[0];
      if (file === undefined) return;
      readSoundFile(file).then(
        (url) => (id === "levelUp" ? setLevelUpSound(url) : setDeathSound(url)),
        (err: unknown) => {
          setSaid(undefined);
          setError(err instanceof Error ? err.message : String(err));
        },
      );
    };
    input.click();
  }

  const importBackup = () =>
    say(async () => {
      const { restored, skipped } = await restore(await pickFile());
      const kept = `${restored.length} stores restored`;
      if (skipped.length === 0) return kept;
      return `${kept}, skipped ${skipped.join(", ")}`;
    });

  return (
    <div className="stack">
      <section className="card">
        <div className="card-head">
          <h2>price check hotkey</h2>
        </div>
        <HotkeyField />
        <p className="hint after">a key another app already owns is reported, not dropped</p>
      </section>

      <section className="card">
        <div className="card-head">
          <h2>trade status</h2>
        </div>
        <select
          value={tradeStatus}
          onChange={(e) => setTradeStatus(e.target.value as typeof tradeStatus)}
        >
          <option value="online">online only, fastest replies</option>
          <option value="securable">online or in a hideout</option>
          <option value="any">anyone, including offline</option>
        </select>
        <p className="hint after">who can answer a search, fewer sellers means a faster reply</p>
      </section>

      <section className="card">
        <div className="card-head">
          <h2>search defaults</h2>
        </div>
        <div className="checks">
          {SEARCH_DEFAULTS.map((option) => (
            <label key={option.key} className="check">
              <input
                type="checkbox"
                checked={searchDefaults[option.key]}
                onChange={(e) => setSearchDefault(option.key, e.target.checked)}
              />
              {option.label}
            </label>
          ))}
          <label className="check">
            <input type="checkbox" checked={pseudo} onChange={(e) => setPseudo(e.target.checked)} />
            sum resistances and attributes
          </label>
        </div>
        <p className="hint after">
          a line is filtered only if its type is ticked and it matches a stat
        </p>
      </section>

      <section className="card">
        <div className="card-head">
          <h2>overlay</h2>
        </div>
        <ul className="mod-list sound-list">
          <li>
            <span className="grow hint">opacity</span>
            <input
              className="alert-volume"
              type="range"
              min={0.3}
              max={1}
              step={0.05}
              value={overlayOpacity}
              aria-label="overlay opacity"
              onChange={(e) => setOverlayOpacity(Number(e.target.value))}
            />
            <span className="overlay-range-end">{Math.round(overlayOpacity * 100)}%</span>
          </li>
        </ul>
        <p className="hint after">the game reads through it</p>
      </section>

      <section className="card">
        <div className="card-head">
          <h2>run alerts</h2>
        </div>
        <ul className="mod-list sound-list">
          {/* Above the alerts: it sets both, reads before the rows it governs. */}
          <li>
            <span className="grow hint">volume</span>
            <input
              className="alert-volume"
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={alertVolume}
              aria-label="alert volume"
              onChange={(e) => setAlertVolume(Number(e.target.value))}
            />
            <span className="overlay-range-end">{Math.round(alertVolume * 100)}%</span>
          </li>
          {ALERTS.map((alert) => {
            const on = alert.id === "levelUp" ? levelUp : death;
            const custom = alert.id === "levelUp" ? levelUpSound : deathSound;
            const set = alert.id === "levelUp" ? setLevelUp : setDeath;
            const replace = alert.id === "levelUp" ? setLevelUpSound : setDeathSound;
            return (
              <li key={alert.id}>
                <label className="check grow">
                  <input type="checkbox" checked={on} onChange={(e) => set(e.target.checked)} />
                  {alert.label}
                </label>
                {custom !== undefined && (
                  <button className="linklike" onClick={() => replace("")}>
                    built-in
                  </button>
                )}
                <button className="linklike" onClick={() => pickAlert(alert.id)}>
                  pick
                </button>
                <button
                  className="linklike"
                  onClick={() => playAlert(alert.id, custom, alertVolume)}
                >
                  play
                </button>
              </li>
            );
          })}
        </ul>
        <p className="hint after">pick to use your own recording instead</p>
      </section>

      <section className="card">
        <div className="card-head">
          <h2>local data</h2>
          <span className="hint">{entries.length} checks on this machine</span>
        </div>
        <div className="row">
          {entries.length > 0 && (
            <ConfirmButton className="danger" question="delete all of them?" onConfirm={clear}>
              clear history
            </ConfirmButton>
          )}
          <button disabled={!isTauri} onClick={exportBackup}>
            export backup
          </button>
          <ConfirmButton question="replace everything with the file?" onConfirm={importBackup}>
            import backup
          </ConfirmButton>
        </div>
        {said !== undefined && <p className="hint after">{said}</p>}
        {error !== undefined && <p className="error after">{error}</p>}
        <p className="hint after">
          one JSON file. importing replaces everything in it. no account, no sync, no telemetry
        </p>
      </section>

      {/* GGG's developer docs ask for this wording in a visible place. */}
      <p className="hint notice">
        This product isn&rsquo;t affiliated with or endorsed by Grinding Gear Games in any way.
      </p>
    </div>
  );
}
