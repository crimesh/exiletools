import { describe, expect, it } from "vite-plus/test";
import type { TreeNode } from "../src/core/pob/types";
import { linkShapes, type Shape } from "../src/lib/connectors";

const ORBITS = [0, 82, 162, 335, 493, 662, 846, 251, 1080, 1322];

function node(over: Partial<TreeNode> & { id: number }): TreeNode {
  return {
    name: `n${over.id}`,
    type: "Normal",
    x: 0,
    y: 0,
    group: null,
    orbit: null,
    orbitIndex: null,
    stats: null,
    icon: null,
    effectImage: null,
    ascendancy: null,
    notable: false,
    mastery: false,
    recipe: null,
    overlay: null,
    ...over,
  };
}

/** Every art name resolves, so only geometry decides the result. */
const size = (name: string) => ({ width: name.includes("LineConnector") ? 1435 : 346, height: 29 });

const input = (a: TreeNode, b: TreeNode, orbit = 0, centres = new Map()) => ({
  a,
  b,
  orbit,
  orbitRadii: ORBITS,
  centres,
  size,
});

/** Distance from the centre to the far edge of a wedge, at a given angle. */
const onCircle = (shape: Shape, angle: number) => {
  if (shape.kind !== "arc") throw new Error("not an arc");
  return {
    x: shape.centre.x + Math.cos(angle) * shape.radius,
    y: shape.centre.y + Math.sin(angle) * shape.radius,
  };
};

describe("linkShapes", () => {
  it("draws a plain link as one line between the two nodes", () => {
    const a = node({ id: 1, x: 0, y: 0 });
    const b = node({ id: 2, x: 300, y: 400 });
    expect(linkShapes(input(a, b))).toEqual([
      { kind: "line", art: "Character", from: { x: 0, y: 0 }, to: { x: 300, y: 400 } },
    ]);
  });

  it("uses the ascendancy art when either end is an ascendancy node", () => {
    const a = node({ id: 1, ascendancy: "Titan" });
    const b = node({ id: 2, x: 100 });
    expect(linkShapes(input(a, b))[0]).toMatchObject({ art: "CharacterAscendancy" });
  });

  it("returns nothing when the art is missing", () => {
    const a = node({ id: 1 });
    const b = node({ id: 2, x: 100 });
    const shapes = linkShapes({ ...input(a, b), size: () => undefined });
    expect(shapes).toEqual([]);
  });

  it("bends two nodes of one orbit around their group", () => {
    // Two nodes on orbit 3, 90 degrees apart.
    const radius = ORBITS[3]!;
    const a = node({ id: 1, group: 7, orbit: 3, x: radius, y: 0 });
    const b = node({ id: 2, group: 7, orbit: 3, x: 0, y: radius });
    const shapes = linkShapes(input(a, b, 0, new Map([[7, { x: 0, y: 0 }]])));
    expect(shapes).toHaveLength(1);
    const [arc] = shapes as [Shape & { kind: "arc" }];
    expect(arc.centre).toEqual({ x: 0, y: 0 });
    // The wedge has to start at one node and end at the other.
    const ends = [onCircle(arc, arc.from), onCircle(arc, arc.from + arc.sweep)];
    const near = (p: { x: number; y: number }, n: TreeNode) =>
      Math.hypot(p.x - n.x, p.y - n.y) < 1e-6;
    expect(ends.some((p) => near(p, a)) && ends.some((p) => near(p, b))).toBe(true);
  });

  it("bends across orbits on a circle through both nodes at that orbit radius", () => {
    const radius = ORBITS[3]!;
    const a = node({ id: 1, group: 1, orbit: 1, x: 0, y: 0 });
    // A point closer to a than the diameter of the orbit-3 circle.
    const b = node({ id: 2, group: 2, orbit: 2, x: 200, y: 0 });
    const shapes = linkShapes(input(a, b, 3));
    expect(shapes).toHaveLength(1);
    const [arc] = shapes as [Shape & { kind: "arc" }];
    expect(arc.radius).toBe(radius);
    for (const n of [a, b]) {
      // Both nodes must sit on the circle that is being drawn.
      expect(Math.hypot(n.x - arc.centre.x, n.y - arc.centre.y)).toBeCloseTo(radius, 6);
    }
  });

  it("falls back to a line when the orbit is wider than the gap allows", () => {
    const a = node({ id: 1, x: 0, y: 0 });
    const b = node({ id: 2, x: 1000, y: 0 });
    // Orbit 1 has an 82 radius, so a 1000-unit chord cannot lie on it.
    expect(linkShapes(input(a, b, 1))[0]).toMatchObject({ kind: "line" });
  });

  it("splits a bend past a quarter circle into two arcs that meet", () => {
    const radius = ORBITS[3]!;
    const a = node({ id: 1, group: 7, orbit: 3, x: radius, y: 0 });
    // 135 degrees round, past the quarter circle one tile can hold.
    const b = node({
      id: 2,
      group: 7,
      orbit: 3,
      x: -radius * Math.SQRT1_2,
      y: radius * Math.SQRT1_2,
    });
    const shapes = linkShapes(input(a, b, 0, new Map([[7, { x: 0, y: 0 }]])));
    expect(shapes).toHaveLength(2);
    const [first, second] = shapes as unknown as [Shape & { kind: "arc" }, Shape & { kind: "arc" }];
    // The bend is shared between the two halves, and the second starts where the first stops.
    expect(first.sweep + second.sweep).toBeCloseTo((Math.PI * 3) / 4, 6);
    expect(first.sweep).toBeCloseTo(second.sweep, 6);
    expect(second.from).toBeCloseTo(first.from + first.sweep, 6);
  });
});
