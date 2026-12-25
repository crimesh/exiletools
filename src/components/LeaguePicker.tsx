import { useLeagues } from "../hooks/useLeagues";
import { useSettings } from "../store/settings";

/** The picker that sits in the rail's head, apart from the screens. At the top, since a native
 *  select's popup only grows down: at the rail's foot it opened into the taskbar. */
export function LeaguePicker() {
  const league = useSettings((state) => state.league);
  const setLeague = useSettings((state) => state.setLeague);
  const leagues = useLeagues();

  return (
    <label className="league">
      <span className="label">league</span>
      <select value={league ?? ""} onChange={(event) => setLeague(event.target.value || undefined)}>
        {league === undefined && <option value="">-</option>}
        {leagues.map((id) => (
          <option key={id} value={id}>
            {id}
          </option>
        ))}
      </select>
    </label>
  );
}
