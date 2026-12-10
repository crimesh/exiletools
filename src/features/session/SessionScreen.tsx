import { useSession, type RunEvent } from "../../store/session";
import { foldVisits, summarize, type Visit } from "../../lib/run";

function clock(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime())
    ? "-"
    : date.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
}

/** Short enough for a band's caption: `42s`, `4m`, `1h 12m`. */
function minutes(ms: number): string {
  const total = Math.round(ms / 60_000);
  if (total < 1) return `${Math.round(ms / 1000)}s`;
  if (total < 60) return `${total}m`;
  return `${Math.floor(total / 60)}h ${total % 60}m`;
}

/** Deaths read as losses, a level or point as a gain, a zone is just where you are. */
const TONE: Record<RunEvent["event"]["kind"], string> = {
  zone: "dim",
  arrived: "",
  "level-up": "up",
  death: "down",
  passive: "up",
  opened: "",
  ended: "dim",
};

/** Exported so the wording is testable: this repo has no component-test harness. */
export function zoneLabel(event: RunEvent["event"]): string {
  switch (event.kind) {
    case "zone":
      return `${event.zone} (${event.level})`;
    case "arrived":
      return `Entered ${event.zone}`;
    case "level-up":
      return `Level ${event.level} ${event.class}`;
    case "death":
      // The name is a player's own, so it keeps whatever case they chose.
      return `${event.name} was slain`;
    case "passive":
      return event.name;
    case "opened":
      return "The game started";
    case "ended":
      return "The game closed";
  }
}

/** A band is a zone: width is the time spent, a line where each death happened. */
function Band({ visit }: { visit: Visit }) {
  const share = (at: number) =>
    `${visit.durationMs === 0 ? 0 : Math.min(100, (at / visit.durationMs) * 100)}%`;
  return (
    <li
      className="band"
      style={{ flexGrow: Math.max(visit.durationMs, 1) }}
      title={`${visit.zone} — ${minutes(visit.durationMs)}, ${visit.deaths} deaths${visit.passives.length > 0 ? `, ${visit.passives.join(", ")}` : ""}`}
    >
      <div className="band-bar">
        {visit.deathAt.map((at, index) => (
          <span key={index} className="band-death" style={{ left: share(at) }} />
        ))}
      </div>
      {/* The area level as a number, not a height: past the campaign they are all 80 anyway. */}
      <span className="band-name">{visit.zone}</span>
      <span className="hint">
        {visit.level > 0 ? `area ${visit.level} · ` : ""}
        {minutes(visit.durationMs)}
        {visit.deaths > 0 && <span className="down"> · {visit.deaths} died</span>}
      </span>
    </li>
  );
}

/** Tonight, as the client log told it. Not persisted: closing the app ends the run. */
export function SessionScreen() {
  const events = useSession((s) => s.events);
  const clear = useSession((s) => s.clear);
  const run = summarize(events);

  // No events at all: the log was not found, or it has no `LOG FILE OPENING` to start from.
  if (run === undefined) {
    return (
      <div className="stack">
        <p className="footnote">no line from the game log yet: play a zone and it fills in</p>
      </div>
    );
  }

  const { fromLevel, toLevel } = run;
  // The arrival already names the area. A generation line is the client's internal id (`G1_2`).
  const trail = events.filter(({ event }) => event.kind !== "zone");
  const { earlier, shown: visits } = foldVisits(run.visits, 6);

  return (
    <div className="stack">
      <div className="row">
        <span className="hint">
          since {clock(run.startedAt)} · {minutes(run.durationMs)}
          {run.zone !== undefined && ` · ${run.zone.name}`}
        </span>
        <span className="grow" />
        {fromLevel !== undefined && toLevel !== undefined && fromLevel !== toLevel && (
          <span className="up">
            Level {fromLevel} → {toLevel}
          </span>
        )}
        {run.deaths > 0 && (
          <span className="down">
            {run.deaths} death{run.deaths === 1 ? "" : "s"}
          </span>
        )}
        {run.passives > 0 && <span className="up">{run.passives} passives</span>}
        {!run.ended && <span className="dim">playing</span>}
        <button className="linklike" onClick={clear}>
          clear
        </button>
      </div>

      {run.visits.length > 0 && (
        <section className="card">
          <p className="label">
            where the time went
            {earlier !== undefined && (
              <span className="hint after">
                {" "}
                — the last {visits.length} areas, {earlier.zones} before them in{" "}
                {minutes(earlier.durationMs)}
                {earlier.deaths > 0 && ` for ${earlier.deaths} deaths`}
              </span>
            )}
          </p>
          <ul className="bands">
            {visits.map((visit) => (
              <Band key={visit.enteredAt + visit.zone} visit={visit} />
            ))}
          </ul>
          <p className="footnote after">width is the time spent, a red line each death</p>
        </section>
      )}

      <section className="card">
        <p className="label">the log</p>
        <ul className="history">
          {trail
            .toReversed()
            .slice(0, 40)
            .map(({ at, event }, index) => (
              <li key={`${at}-${index}`}>
                <span className="hint">{clock(at)}</span>
                <span className={TONE[event.kind]}>{zoneLabel(event)}</span>
              </li>
            ))}
        </ul>
        {trail.length > 40 && <p className="footnote after">the last 40 of {trail.length} lines</p>}
      </section>
    </div>
  );
}
