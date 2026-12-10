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

/** Saved order: unknown ids dropped, new screens appended, so an old list cannot hide one. */
export function railOrder(saved: readonly string[]): RailId[] {
  const known = saved.filter((id): id is RailId => (RAIL_IDS as readonly string[]).includes(id));
  const missing = RAIL_IDS.filter((id) => !known.includes(id));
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
