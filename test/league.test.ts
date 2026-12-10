import { describe, expect, it } from "vite-plus/test";

import { keptLeague, shownLeague } from "../src/lib/league";

const URL = "https://www.pathofexile.com/trade2/search/poe2/Rise%20of%20the%20Abyssal/abc123";

describe("which league a price is labelled with", () => {
  it("uses the setting while a search is in flight", () => {
    // The store still holds the previous search's league. Showing it would label the new search
    // with the old league, which is what the overlay and the screen disagreed about.
    expect(shownLeague("item text", "Dawn of the Hunt", "searching", "Standard")).toBe(
      "Dawn of the Hunt",
    );
  });

  it("uses the league the listings came from once the search is done", () => {
    expect(shownLeague("item text", "Dawn of the Hunt", "done", "Standard")).toBe("Standard");
  });

  it("falls back to the setting when a finished search recorded no league", () => {
    expect(shownLeague("item text", "Dawn of the Hunt", "done", undefined)).toBe(
      "Dawn of the Hunt",
    );
  });

  it("uses the URL's own league whatever the setting says", () => {
    // A pasted trade URL is searched in its own league, so the setting would be a lie next to it.
    expect(shownLeague(URL, "Dawn of the Hunt", "idle", undefined)).toBe("Rise of the Abyssal");
  });

  it("has nothing to show with no setting and no search", () => {
    expect(shownLeague("item text", undefined, "idle", undefined)).toBeUndefined();
  });
});

describe("which league the picker keeps", () => {
  const LEAGUES = ["Rise of the Abyssal", "Hardcore Rise of the Abyssal", "Standard"];

  it("takes the current challenge league when nothing is saved", () => {
    expect(keptLeague(LEAGUES, undefined)).toBe("Rise of the Abyssal");
  });

  it("keeps a saved league the server still lists", () => {
    expect(keptLeague(LEAGUES, "Standard")).toBe("Standard");
  });

  it("replaces a saved league that has rotated out, so searches stop 404ing", () => {
    expect(keptLeague(LEAGUES, "Dawn of the Hunt")).toBe("Rise of the Abyssal");
  });

  it("changes nothing when the list could not be fetched", () => {
    expect(keptLeague([], "Standard")).toBeUndefined();
  });
});
