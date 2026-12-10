import { describe, expect, it, beforeEach } from "vite-plus/test";
import { MAX_EVENTS, useSession, type LogEvent, type RunEvent } from "../src/store/session";
import { foldVisits, summarize } from "../src/lib/run";

beforeEach(() => useSession.setState({ events: [] }));

const at = (minutes: number) => new Date(Date.UTC(2025, 8, 11, 18, minutes, 0)).toISOString();
const line = (at: string, event: LogEvent): RunEvent => ({ at, event });

describe("useSession", () => {
  it("keeps every line, in order, with the log's own time", () => {
    const { feed } = useSession.getState();
    // The client's stamp, not the app's: a replay keeps the evening's real times.
    feed("2026-12-05T12:18:19", { kind: "zone", zone: "MapCrypt", level: 65 });
    feed("2026-12-05T12:19:40", { kind: "death", name: "Kvan" });
    const events = useSession.getState().events;
    expect(events.map((entry) => entry.event.kind)).toEqual(["zone", "death"]);
    expect(events.map((entry) => entry.at)).toEqual(["2026-12-05T12:18:19", "2026-12-05T12:19:40"]);
  });

  it("forgets the oldest line past the cap, so a long session stays bounded", () => {
    const { feed } = useSession.getState();
    for (let i = 0; i < MAX_EVENTS + 5; i++) feed(at(0), { kind: "death", name: "Kvan" });
    const events = useSession.getState().events;
    expect(events).toHaveLength(MAX_EVENTS);
  });

  it("clears the run", () => {
    useSession.getState().feed(at(0), { kind: "death", name: "Kvan" });
    useSession.getState().clear();
    expect(useSession.getState().events).toEqual([]);
  });
});

describe("summarize", () => {
  it("has nothing to say without events", () => {
    expect(summarize([])).toBeUndefined();
  });

  it("counts deaths and passives, and takes the high-water level", () => {
    const run = summarize([
      line(at(0), { kind: "arrived", zone: "Ogham Farmlands" }),
      line(at(1), { kind: "level-up", name: "Kvan", class: "Mercenary", level: 16 }),
      line(at(2), { kind: "death", name: "Kvan" }),
      line(at(3), { kind: "death", name: "Kvan" }),
      line(at(4), { kind: "passive", name: "Skill Speed" }),
      // A new character re-emits a lower level. The run's level must not go backwards.
      line(at(5), { kind: "level-up", name: "Alt", class: "Ranger", level: 2 }),
    ]);
    expect(run).toMatchObject({ deaths: 2, passives: 1, fromLevel: 16, toLevel: 16 });
  });

  it("bands the run by arrival, with each death placed inside its band", () => {
    const run = summarize([
      line(at(0), { kind: "zone", zone: "G1_2", level: 4 }),
      line(at(0), { kind: "arrived", zone: "Ogham Farmlands" }),
      line(at(2), { kind: "death", name: "Kvan" }),
      line(at(6), { kind: "zone", zone: "G1_town", level: 15 }),
      line(at(6), { kind: "arrived", zone: "Clearfell Encampment" }),
      line(at(10), { kind: "death", name: "Kvan" }),
    ]);
    expect(run?.visits).toMatchObject([
      { zone: "Ogham Farmlands", level: 4, deaths: 1, deathAt: [120_000] },
      // The last zone stays open: its width runs to the last line the app saw.
      { zone: "Clearfell Encampment", level: 15, deaths: 1, deathAt: [240_000] },
    ]);
    expect(run?.visits[0]?.durationMs).toBe(360_000);
    expect(run?.zone).toEqual({ name: "Clearfell Encampment", level: 15 });
    expect(run?.durationMs).toBe(600_000);
  });

  it("takes the level of the area generated just before the arrival", () => {
    // The client names the area by internal id when it generates it and by display name on
    // arrival, so the two cannot be paired by name. Order is the only link.
    const run = summarize([
      line(at(0), { kind: "zone", zone: "MapCrypt", level: 78 }),
      line(at(0), { kind: "arrived", zone: "Crypt" }),
      // A generated area nobody entered, then an arrival: the level belongs to neither.
      line(at(1), { kind: "zone", zone: "HideoutCanal", level: 65 }),
      line(at(2), { kind: "zone", zone: "MapEpitaph", level: 78 }),
      line(at(3), { kind: "arrived", zone: "Epitaph" }),
    ]);
    expect(run?.visits).toMatchObject([
      { zone: "Crypt", level: 78 },
      { zone: "Epitaph", level: 78 },
    ]);
  });

  it("draws no band for an area the player never arrived in", () => {
    const run = summarize([
      line(at(0), { kind: "zone", zone: "MapCrypt", level: 78 }),
      line(at(0), { kind: "arrived", zone: "Crypt" }),
      line(at(1), { kind: "zone", zone: "MapEpitaph", level: 78 }),
    ]);
    expect(run?.visits.map((visit) => visit.zone)).toEqual(["Crypt"]);
  });

  it("keeps the passives of each zone, by name", () => {
    const run = summarize([
      line(at(0), { kind: "arrived", zone: "Clearfell" }),
      line(at(1), { kind: "passive", name: "Skill Speed" }),
      line(at(2), { kind: "passive", name: "Resilient" }),
      line(at(3), { kind: "arrived", zone: "The Grelwood" }),
    ]);
    expect(run?.visits.map((visit) => visit.passives)).toEqual([["Skill Speed", "Resilient"], []]);
    expect(run?.passives).toBe(2);
  });

  it("marks a run the client closed, and leaves a live one open", () => {
    const open = summarize([line(at(0), { kind: "arrived", zone: "Clearfell" })]);
    const closed = summarize([
      line(at(0), { kind: "arrived", zone: "Clearfell" }),
      line(at(1), { kind: "ended" }),
    ]);
    expect(open?.ended).toBe(false);
    expect(closed?.ended).toBe(true);
  });

  it("drops an earlier launch when the log is replayed", () => {
    const run = summarize([
      line(at(0), { kind: "arrived", zone: "Crypt" }),
      line(at(1), { kind: "death", name: "Kvan" }),
      line(at(2), { kind: "ended" }),
      line(at(3), { kind: "opened" }),
      line(at(4), { kind: "arrived", zone: "Clearfell" }),
      line(at(5), { kind: "death", name: "Kvan" }),
    ]);
    expect(run).toMatchObject({ startedAt: at(3), deaths: 1, ended: false });
    expect(run?.visits.map((visit) => visit.zone)).toEqual(["Clearfell"]);
  });

  it("counts a death before any arrival in the total, in no band", () => {
    const run = summarize([
      line(at(0), { kind: "death", name: "Kvan" }),
      line(at(1), { kind: "arrived", zone: "Ogham Farmlands" }),
    ]);
    expect(run).toMatchObject({ deaths: 1, visits: [{ zone: "Ogham Farmlands", deaths: 0 }] });
  });
});

describe("foldVisits", () => {
  const visit = (zone: string, durationMs: number, deaths = 0) => ({
    zone,
    level: 80,
    enteredAt: at(0),
    durationMs,
    deaths,
    deathAt: [],
    passives: [],
    levelAt: undefined,
  });

  it("keeps a short run whole", () => {
    const visits = [visit("A", 1000)];
    expect(foldVisits(visits, 12)).toEqual({ earlier: undefined, shown: visits });
  });

  it("totals everything past the keep count into one earlier band", () => {
    const visits = Array.from({ length: 15 }, (_, index) => visit(`zone ${index}`, 60_000, 1));
    const { earlier, shown } = foldVisits(visits, 12);
    expect(shown).toHaveLength(12);
    // The newest zones stay: they are the ones a player reads.
    expect(shown.at(-1)?.zone).toBe("zone 14");
    expect(earlier).toEqual({ zones: 3, durationMs: 180_000, deaths: 3 });
  });

  it("keeps every zone when the count is exactly the limit", () => {
    const visits = Array.from({ length: 12 }, () => visit("A", 1000));
    expect(foldVisits(visits, 12).earlier).toBeUndefined();
  });
});
