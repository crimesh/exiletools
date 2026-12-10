import { create } from "zustand";

/** What the rust tailer emits on `game-log`, one per recognized line. */
export type LogEvent =
  /** An area was generated, under the client's internal id (`MapCrypt`). Not an arrival. */
  | { kind: "zone"; zone: string; level: number }
  /** The loading screen finished, the player is in the area under the name the game shows. */
  | { kind: "arrived"; zone: string }
  | { kind: "level-up"; name: string; class: string; level: number }
  | { kind: "death"; name: string }
  /** A passive node, by the name the tree shows. Also how an atlas point is spent. */
  | { kind: "passive"; name: string }
  /** The game started: everything before it is another session. */
  | { kind: "opened" }
  /** The client let go of the run, a graceful quit or the server's end. */
  | { kind: "ended" };

/** One line of the session as it happened. `at` is the client's stamp, `2026-12-05T12:18:19`. */
export interface RunEvent {
  at: string;
  event: LogEvent;
}

/** What the rust tailer emits, the event and the log line's own time. */
export interface Line {
  at: string;
  event: LogEvent;
}

/** Enough for hours of play without letting a long session grow without bound. */
export const MAX_EVENTS = 300;

/** Follows the client log, not persisted, and the tailer seeks to the end of the file. */
interface SessionStore {
  /** Oldest first, capped at `MAX_EVENTS`. `summarize` in `lib/run` turns it into numbers. */
  events: RunEvent[];
  /** `at` comes from the log's own clock, so a replay keeps the times it happened. */
  feed: (at: string, event: LogEvent) => void;
  clear: () => void;
}

export const useSession = create<SessionStore>((set) => ({
  events: [],
  feed: (at, event) =>
    set((state) => {
      // A launch that dies and reopens logs `LOG FILE OPENING` twice, so the second wins.
      const last = state.events.at(-1);
      if (event.kind === "opened" && last?.event.kind === "opened") {
        return { events: [...state.events.slice(0, -1), { at, event }] };
      }
      return { events: [...state.events, { at, event }].slice(-MAX_EVENTS) };
    }),
  clear: () => set({ events: [] }),
}));
