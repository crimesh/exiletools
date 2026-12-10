/**
 * The two run alerts, played when the client log says so. Built-ins are `levelup.ogg` and
 * `death.ogg` in `public/sounds`. A custom recording replaces either, stored as a data url.
 */

export interface Alert {
  id: "levelUp" | "death";
  /** Its file in `public/sounds`, without the extension. */
  file: string;
  label: string;
}

export const ALERTS: readonly Alert[] = [
  { id: "levelUp", file: "levelup", label: "level up" },
  { id: "death", file: "death", label: "death" },
];

/** Bigger than any alert needs and small enough that two of them fit beside the stores. */
export const MAX_SOUND_BYTES = 2_000_000;

/** A picked file as a data url, so the choice survives a restart without a filesystem plugin.
 *  An oversized file is rejected, it would fill localStorage and take every other store down. */
export function readSoundFile(file: File): Promise<string> {
  if (file.size > MAX_SOUND_BYTES) {
    const mb = (MAX_SOUND_BYTES / 1_000_000).toFixed(0);
    return Promise.reject(new Error(`${file.name} is over ${mb} MB`));
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const url = reader.result;
      if (typeof url === "string") resolve(url);
      else reject(new Error(`could not read ${file.name}`));
    };
    reader.onerror = () => reject(new Error(`could not read ${file.name}`));
    reader.readAsDataURL(file);
  });
}

/** Plays `custom` when set, else the built-in. A failed play is logged, never swallowed. */
export function playAlert(id: Alert["id"], custom?: string, volume = 1): void {
  const file = ALERTS.find((alert) => alert.id === id)?.file;
  if (file === undefined) return;
  const audio = new Audio(custom ?? `/sounds/${file}.ogg`);
  audio.volume = volume;
  // Not swallowed: a silent CSP block once left the button doing nothing.
  void audio.play().catch((error: unknown) => console.warn(`alert ${id} did not play:`, error));
}
