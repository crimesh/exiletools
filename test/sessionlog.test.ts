import { describe, expect, it, beforeEach } from "vite-plus/test";
import { useSession } from "../src/store/session";
import { zoneLabel } from "../src/features/session/SessionScreen";

const at = "2026-12-05T12:06:12";

beforeEach(() => useSession.setState({ events: [] }));

describe("the session log's wording", () => {
  it("starts every line with a capital", () => {
    expect(zoneLabel({ kind: "arrived", zone: "The Riverbank" })).toBe("Entered The Riverbank");
    expect(zoneLabel({ kind: "level-up", name: "x", class: "Mercenary", level: 16 })).toBe(
      "Level 16 Mercenary",
    );
    expect(zoneLabel({ kind: "opened" })).toBe("The game started");
    expect(zoneLabel({ kind: "ended" })).toBe("The game closed");
  });

  it("leaves a player's own name as they wrote it", () => {
    expect(zoneLabel({ kind: "death", name: "xX_slayer_Xx" })).toBe("xX_slayer_Xx was slain");
    expect(zoneLabel({ kind: "passive", name: "Skill Speed" })).toBe("Skill Speed");
  });
});

describe("a game start written twice", () => {
  it("keeps one start line when the client opens the log twice", () => {
    // A launch that dies and reopens writes `LOG FILE OPENING` twice, nine seconds apart.
    useSession.getState().feed(at, { kind: "opened" });
    useSession.getState().feed("2026-12-05T12:06:21", { kind: "opened" });
    const events = useSession.getState().events;
    expect(events).toHaveLength(1);
    expect(events[0]?.at).toBe("2026-12-05T12:06:21");
  });

  it("keeps a start line that follows real play", () => {
    useSession.getState().feed(at, { kind: "opened" });
    useSession.getState().feed(at, { kind: "arrived", zone: "The Riverbank" });
    useSession.getState().feed(at, { kind: "opened" });
    expect(useSession.getState().events).toHaveLength(3);
  });
});
