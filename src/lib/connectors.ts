import type { TreeNode } from "../../src/core/pob/types";

/** PoB paints art along each connector: a straight link is a rotated strip, a bend an arc. */

export interface Point {
  x: number;
  y: number;
}

/** `type` is the art stem without its state suffix, e.g. `Orbit3` or `LineConnector`. */
export type Shape =
  | { kind: "line"; art: string; from: Point; to: Point }
  /** A wedge around `centre`, radians, clockwise for +y down. `sweep` is positive. */
  | {
      kind: "arc";
      art: string;
      orbit: number;
      centre: Point;
      from: number;
      sweep: number;
      radius: number;
    };

export interface ShapeInput {
  a: TreeNode;
  b: TreeNode;
  /** The connection's orbit offset from tree data: 0 is straight, anything else is an arc. */
  orbit: number;
  orbitRadii: number[];
  /** Group centres by id: a link inside one group of one orbit bends around that group. */
  centres: ReadonlyMap<number, Point>;
  /** Art size for a state-less stem, e.g. `CharacterOrbit3`. Undefined when not decoded. */
  size: (name: string) => { width: number; height: number } | undefined;
}

/** The shapes one link needs: none when art is missing, else one line or one or two arcs. */
export function linkShapes(input: ShapeInput): Shape[] {
  const { a, b, orbit, orbitRadii, centres, size } = input;
  const art = a.ascendancy !== null || b.ascendancy !== null ? "CharacterAscendancy" : "Character";

  if (orbit !== 0) {
    const bent = byChord(a, b, orbit, orbitRadii, art, size);
    if (bent) return bent;
  }
  const ring = byGroup(a, b, orbit, orbitRadii, centres, art, size);
  if (ring) return ring;

  const strip = size(`${art}LineConnector`);
  if (!strip || (a.x === b.x && a.y === b.y)) return [];
  return [{ kind: "line", art, from: { x: a.x, y: a.y }, to: { x: b.x, y: b.y } }];
}

/** Two nodes on one orbit of one group: the line follows the ring they share. */
function byGroup(
  a: TreeNode,
  b: TreeNode,
  orbit: number,
  orbitRadii: number[],
  centres: ReadonlyMap<number, Point>,
  art: string,
  size: ShapeInput["size"],
): Shape[] | undefined {
  if (
    orbit !== 0 ||
    a.group === null ||
    a.group !== b.group ||
    a.orbit === null ||
    a.orbit !== b.orbit
  ) {
    return undefined;
  }
  const centre = centres.get(a.group);
  // PoB writes orbitRadii[o + 1]: Lua arrays start at 1, this one starts at 0.
  const radius = orbitRadii[a.orbit];
  if (!centre || !radius) return undefined;
  return wedge(centre, radius, a, b, a.orbit, art, size);
}

/** Different orbits: the bend runs along the circle the connection's orbit names. */
function byChord(
  a: TreeNode,
  b: TreeNode,
  orbit: number,
  orbitRadii: number[],
  art: string,
  size: ShapeInput["size"],
): Shape[] | undefined {
  const radius = orbitRadii[Math.abs(orbit)];
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const chord = Math.hypot(dx, dy);
  // A chord longer than the diameter cannot lie on that circle, and PoB draws a straight line.
  if (!radius || chord === 0 || chord >= radius * 2) return undefined;
  // The circle's centre is off the chord's midpoint, on the side the orbit's sign picks.
  const offset = Math.sqrt(radius * radius - (chord * chord) / 4) * (orbit > 0 ? 1 : -1);
  const centre = {
    x: a.x + dx / 2 + (offset * dy) / chord,
    y: a.y + dy / 2 - (offset * dx) / chord,
  };
  return wedge(centre, radius, a, b, Math.abs(orbit), art, size);
}

/** Arcs around one centre. The tiles hold a quarter circle, so a wider bend takes two. */
function wedge(
  centre: Point,
  radius: number,
  a: TreeNode,
  b: TreeNode,
  orbit: number,
  art: string,
  size: ShapeInput["size"],
): Shape[] | undefined {
  const tile = size(`${art}Orbit${orbit}`);
  if (!tile) return undefined;
  const start = Math.atan2(a.y - centre.y, a.x - centre.x);
  // Take the short way round, then turn a backwards sweep into a forwards one from the far end.
  let sweep = Math.atan2(b.y - centre.y, b.x - centre.x) - start;
  if (sweep > Math.PI) sweep -= Math.PI * 2;
  if (sweep < -Math.PI) sweep += Math.PI * 2;
  const from = sweep < 0 ? start + sweep : start;
  sweep = Math.abs(sweep);

  const piece = (offset: number, span: number): Shape => ({
    kind: "arc",
    art,
    orbit,
    centre,
    from: from + offset,
    sweep: span,
    radius,
  });
  return sweep <= Math.PI / 2
    ? [piece(0, sweep)]
    : [piece(0, sweep / 2), piece(sweep / 2, sweep / 2)];
}
