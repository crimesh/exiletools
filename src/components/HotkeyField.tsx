import { useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { isTauri } from "../lib/env";
import { accelerator, isModifierOnly, showHotkey } from "../lib/hotkey";
import { useSettings } from "../store/settings";

/** Records a combo and hands it to rust, which owns registration. A refused press leaves the old
 *  key working and shows why. */
export function HotkeyField() {
  const hotkey = useSettings((s) => s.hotkey);
  const setHotkey = useSettings((s) => s.setHotkey);
  const [recording, setRecording] = useState(false);
  const [error, setError] = useState<string | undefined>(undefined);

  async function save(next: string) {
    setRecording(false);
    setError(undefined);
    if (!isTauri) {
      setHotkey(next);
      return;
    }
    try {
      setHotkey(await invoke<string>("set_price_hotkey", { hotkey: next }));
    } catch (err) {
      setError(String(err));
    }
  }

  return (
    <div className="hotkey-field">
      <button
        className={recording ? "hotkey-record on" : "hotkey-record"}
        onClick={() => {
          setError(undefined);
          setRecording(true);
        }}
        onBlur={() => setRecording(false)}
        onKeyDown={(event) => {
          if (!recording) return;
          event.preventDefault();
          if (event.key === "Escape") return setRecording(false);
          if (isModifierOnly(event)) return;
          const next = accelerator(event);
          // A bare key would fire on every press anywhere: only a combo is accepted.
          if (next === undefined || !next.includes("+")) {
            setError("hold a modifier and one more key");
            return;
          }
          void save(next);
        }}
        title={
          recording
            ? "press the combination, escape to cancel"
            : "click, then press the new combination"
        }
      >
        {recording ? "press a combination…" : showHotkey(hotkey)}
      </button>
      {error !== undefined && (
        <div className="row">
          <span className="error">{error}</span>
          <button className="linklike" onClick={() => void save("CmdOrCtrl+D")}>
            use default
          </button>
        </div>
      )}
      {!isTauri && <p className="hint">the app registers this, a browser tab cannot</p>}
    </div>
  );
}
