import type { RunEvent } from "../store/session";

/** One zone, from the log line that entered it to the one that left it. */
export interface Visit {
  zone: string;
  /** The area's level, not the character's. */
  level: number;
  enteredAt: string;
  durationMs: number;
  deaths: number;
  /** Each death's offset into the visit, in ms. Divide by `durationMs` for a position. */
  deathAt: number[];
  /** The passive nodes allocated here, in order. */
  passives: string[];
  /** The character's level when the visit ended, absent before the first level-up was logged. */
  levelAt: number | undefined;
}

export interface Run {
  /** The first event the app saw. The log is tailed from its end, so older play is not here. */
  startedAt: string;
  endedAt: string;
  durationMs: number;
  /** The zone the run ended in. */
  zone: { name: string; level: number } | undefined;
  /** The level the run's first level-up reported, which is where the run began. */
  fromLevel: number | undefined;
  toLevel: number | undefined;
  deaths: number;
  passives: number;
  /** The client closed the game during the run, so this is not still being played. */
  ended: boolean;
  /** In the order they were entered, the zone the run ended in last. */
  visits: Visit[];
}

/** The bands before the ones worth drawing, totalled. */
export interface Earlier {
  zones: number;
  durationMs: number;
  deaths: number;
}

interface Open {
  zone: string;
  level: number;
  enteredAt: string;
  startedAt: number;
  deathAt: number[];
  passives: string[];
}

/** The run as the screen reads it: a band per zone, and the totals the header shows. The log names
 *  no character and no party, so every death and level-up it writes is the run's own. A death
 *  before any zone line belongs to no band, only to the total. */
export function summarize(events: readonly RunEvent[]): Run | undefined {
  const first = events[0];
  const last = events.at(-1);
  if (first === undefined || last === undefined) return;

  const visits: Visit[] = [];
  let open: Open | undefined;
  let level: number | undefined;
  let fromLevel: number | undefined;
  let deaths = 0;
  let passives = 0;
  let ended = false;
  // The log holds more than one session when it is replayed from a file.
  let start = first.at;

  const close = (at: string) => {
    if (open === undefined) return;
    visits.push({
      zone: open.zone,
      level: open.level,
      enteredAt: open.enteredAt,
      durationMs: Math.max(0, new Date(at).getTime() - open.startedAt),
      deaths: open.deathAt.length,
      deathAt: open.deathAt,
      passives: open.passives,
      levelAt: level,
    });
    open = undefined;
  };

  /** The area the client just generated, waiting for the player to arrive in it. Its name is the
   *  client's internal id (`MapCrypt`), the arrival carries the game's name (`Crypt`), so the two
   *  cannot be paired by name: the generation line is the one before arrival. */
  let generated: number | undefined;

  for (const { at, event } of events) {
    switch (event.kind) {
      case "zone":
        // Not an arrival: a re-roll or a party member's map logs this too.
        generated = event.level;
        break;
      case "arrived":
        close(at);
        open = {
          zone: event.zone,
          level: generated ?? 0,
          enteredAt: at,
          startedAt: new Date(at).getTime(),
          deathAt: [],
          passives: [],
        };
        generated = undefined;
        break;
      case "level-up":
        fromLevel ??= event.level;
        level = level === undefined ? event.level : Math.max(level, event.level);
        break;
      case "death":
        deaths += 1;
        open?.deathAt.push(Math.max(0, new Date(at).getTime() - open.startedAt));
        break;
      case "passive":
        passives += 1;
        open?.passives.push(event.name);
        break;
      case "ended":
        ended = true;
        break;
      case "opened":
        // A new launch: whatever came before it is another session, not this run.
        visits.length = 0;
        open = undefined;
        level = undefined;
        fromLevel = undefined;
        deaths = 0;
        passives = 0;
        ended = false;
        start = at;
        break;
    }
  }
  close(last.at);

  const lastVisit = visits.at(-1);
  return {
    startedAt: start,
    endedAt: last.at,
    durationMs: Math.max(0, new Date(last.at).getTime() - new Date(start).getTime()),
    zone: lastVisit === undefined ? undefined : { name: lastVisit.zone, level: lastVisit.level },
    fromLevel,
    toLevel: level,
    deaths,
    passives,
    ended,
    visits,
  };
}

/** The last `keep` bands, and everything before them as one total: a long run is hundreds of
 *  zones, and past a dozen the strip is unreadable slivers. The newest bands are what to read. */
export function foldVisits(
  visits: readonly Visit[],
  keep: number,
): { earlier: Earlier | undefined; shown: readonly Visit[] } {
  if (visits.length <= keep) return { earlier: undefined, shown: visits };
  const earlier = visits.slice(0, visits.length - keep);
  return {
    earlier: {
      zones: earlier.length,
      durationMs: earlier.reduce((sum, visit) => sum + visit.durationMs, 0),
      deaths: earlier.reduce((sum, visit) => sum + visit.deaths, 0),
    },
    shown: visits.slice(-keep),
  };
}
