import { useState, type ReactNode } from "react";
import { ICONS, LABELS, moveItem, type RailId, type Screen } from "../lib/rail";

/** The screens rail: drag one onto another to reorder it, and the order is kept. `head` sits under
 *  the brand, `foot` at the bottom; settings is a screen of its own, so the desktop passes it. */
export function Rail({
  rail,
  screen,
  onPick,
  onOrder,
  head,
  foot,
  settings = false,
}: {
  rail: readonly RailId[];
  screen: Screen;
  onPick: (id: Screen) => void;
  onOrder: (order: RailId[]) => void;
  head?: ReactNode;
  foot?: ReactNode;
  settings?: boolean;
}) {
  // Dragged item and its landing target. Only the target shows a line.
  const [dragging, setDragging] = useState<RailId | undefined>();
  const [over, setOver] = useState<RailId | undefined>();

  const end = () => {
    setDragging(undefined);
    setOver(undefined);
  };

  const item = (id: RailId | "settings") => (
    <button
      key={id}
      className={[
        "rail-item",
        screen === id ? "on" : "",
        id !== "settings" && over === id && dragging !== undefined && dragging !== id ? "drop" : "",
        dragging === id ? "taking" : "",
      ]
        .filter(Boolean)
        .join(" ")}
      onClick={() => onPick(id)}
      draggable={id !== "settings"}
      onDragStart={(event) => {
        if (id === "settings") return;
        setDragging(id);
        event.dataTransfer.effectAllowed = "move";
      }}
      onDragOver={(event) => {
        if (id === "settings") return;
        event.preventDefault();
        event.dataTransfer.dropEffect = "move";
        setOver(id);
      }}
      onDragLeave={() => setOver((current) => (current === id ? undefined : current))}
      onDrop={(event) => {
        event.preventDefault();
        if (dragging !== undefined && id !== "settings") onOrder(moveItem(rail, dragging, id));
        end();
      }}
      onDragEnd={end}
    >
      <svg className="glyph" viewBox="0 0 24 24" aria-hidden>
        <path d={ICONS[id]} />
      </svg>
      {LABELS[id]}
    </button>
  );

  return (
    <nav className="rail">
      <span className="brand">
        exile<span>tools</span>
      </span>
      {head}
      {rail.map(item)}
      {(settings || foot !== undefined) && (
        <div className="rail-foot">
          {settings && item("settings")}
          {foot}
        </div>
      )}
    </nav>
  );
}
