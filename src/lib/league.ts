import { searchUrlTarget } from "../../src/core/trade";
import type { CheckState } from "../store/pricecheck";

/** The league to keep once the server lists them. A saved league the server no longer lists
 *  would 404 every search, so fall back to `leagues[0]`, the current challenge league. */
export function keptLeague(
  leagues: readonly string[],
  saved: string | undefined,
): string | undefined {
  return saved !== undefined && leagues.includes(saved) ? saved : leagues[0];
}

/** The league to show next to a price. A pasted trade URL names its own league and is searched
 *  in it, so the setting must not be shown there. While a search runs the setting is the answer. */
export function shownLeague(
  text: string,
  setting: string | undefined,
  state: CheckState,
  found: string | undefined,
): string | undefined {
  const url = searchUrlTarget(text);
  if (url !== undefined) return url.league;
  return state === "done" ? (found ?? setting) : setting;
}
