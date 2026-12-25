/** Every screen, rail or foot. Settings sits at the foot, not in `RAIL_IDS`. */
export type Screen = (typeof RAIL_IDS)[number] | "settings";

/** The screens the rail lists, in their default order. Settings sits at the foot, not here. */
export const RAIL_IDS = [
  "price",
  "waystone",
  "craft",
  "planner",
  "economy",
  "flips",
  "session",
  "history",
] as const;

export type RailId = (typeof RAIL_IDS)[number];

/** What a browser can run: the worker serves prices, so economy and flips come along; trade search
 *  and the client log still need a native process. */
const WEB: readonly RailId[] = ["waystone", "craft", "planner", "economy", "flips"];

/** Saved order: unknown ids dropped, new screens appended, so an old list cannot hide one.
 *  `web` narrows the list to what the host can actually do. */
export function railOrder(saved: readonly string[], web = false): RailId[] {
  const allowed = web ? WEB : RAIL_IDS;
  const known = saved.filter((id): id is RailId => (allowed as readonly string[]).includes(id));
  const missing = allowed.filter((id) => !known.includes(id));
  return [...new Set([...known, ...missing])];
}

/** The order after dragging `from` onto `to`, unchanged when either is missing. */
export function moveItem(order: readonly RailId[], from: RailId, to: RailId): RailId[] {
  const next = [...order];
  const start = next.indexOf(from);
  const end = next.indexOf(to);
  if (start === -1 || end === -1 || start === end) return next;
  next.splice(start, 1);
  next.splice(end, 0, from);
  return next;
}

/** Inline strokes, not a font: a glyph would take whatever weight the system picks. */
export const ICONS: Record<Screen, string> = {
  price: "M11 4.5a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13ZM15.8 15.8 20.5 20.5",
  planner: "M12 2.5 4 7v10l8 5 8-5V7l-8-4.5ZM4.4 7.2 12 11.5l7.6-4.3M12 11.5V21.5",
  economy: "M4 20v-6M9.3 20V8M14.6 20v-8M20 20V4",
  flips: "M4 8h13.5L14 4.5M20 16H6.5L10 19.5",
  // A mallet at an angle: reads as craft, shares no shape with the others.
  craft: "M4.6 9.6 9.6 4.6l4.4 4.4-5 5zM12 12.2 19.8 20",
  waystone: "M12 2.8 20 7.5v9L12 21.2 4 16.5v-9zM12 7.5v9M8 10l8 4M16 10l-8 4",
  history: "M12 4.5a7.5 7.5 0 1 0 0 15 7.5 7.5 0 0 0 0-15ZM12 8v4.4l3.4 2.1",
  // A run of beats, tallest last: the shape the session screen draws.
  session: "M3.5 17.5h3v-6h-3zM10.3 17.5h3v-11h-3zM17.1 17.5h3v-4h-3z",
  settings:
    "M4 7.5h9M17.5 7.5H20M4 16.5h4M12.5 16.5H20M15 5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5ZM9.5 14a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5Z",
};

export const LABELS: Record<Screen, string> = {
  price: "price check",
  waystone: "waystone",
  planner: "planner",
  economy: "economy",
  flips: "flips",
  craft: "craft",
  history: "history",
  session: "session",
  settings: "settings",
};

export const TITLES: Record<Screen, string> = {
  price: "price check",
  planner: "build planner",
  economy: "economy",
  flips: "currency flips",
  craft: "crafting cost",
  waystone: "waystone check",
  history: "history",
  session: "session",
  settings: "settings",
};
