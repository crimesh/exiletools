import { shortcutSheet } from "../lib/keys";

/** The key table, from the helper the handler matches. Closes on Escape or a click. `price` is
 *  whether the host has the price check, whose keys mean nothing without it. */
export function Shortcuts({
  screens,
  price,
  onClose,
}: {
  screens: number;
  price: boolean;
  onClose: () => void;
}) {
  return (
    <div className="shortcut-backdrop" onClick={onClose}>
      <div className="card shortcut-sheet" onClick={(event) => event.stopPropagation()}>
        <div className="card-head">
          <h2>keys</h2>
          <span className="hint">this window only</span>
        </div>
        <table>
          <tbody>
            {shortcutSheet(screens, price).map((row) => (
              <tr key={row.keys}>
                <td className="shortcut-keys">
                  <kbd>{row.keys}</kbd>
                </td>
                <td className="dim">{row.action}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
