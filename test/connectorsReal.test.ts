import { describe, expect, it } from "vite-plus/test";
import { LATEST_TREE, readTree } from "./latestTree";
import type { Plate, TreeNode } from "../src/core/pob/types";
import { linkShapes } from "../src/lib/connectors";

/**
 * Real tree, checked against itself: every link's art has to start on one node and stop on the
 * other, or the tree renders with lines floating off the nodes.
 *
 * Node positions derived as PoB does (`PassiveTree.lua:529-531`), since the tree data stores only
 * group, orbit and orbit index.
 */
const tree = readTree(LATEST_TREE) as {
  constants: { orbitRadii: number[]; orbitAnglesByOrbit: number[][] };
  groups: Array<{ nodes: number[]; x: number; y: number } | null>;
  nodes: Record<
    string,
    Record<string, never> & {
      group?: number;
      orbit?: number;
      orbitIndex?: number;
      name?: string;
      ascendancyName?: string;
      connections?: Array<{ id: number; orbit: number }>;
    }
  >;
  classes: Array<{
    background: Plate;
    ascendancies: Array<{ background: Plate }>;
  }>;
};

/** Skipped without LuaJIT or the vendor, like the engine tests: this parses the real tree. */
const available = tree !== undefined;
const raw = tree ?? {
  constants: { orbitRadii: [], orbitAnglesByOrbit: [] },
  groups: [],
  nodes: {},
  classes: [],
};

const orbitRadii: number[] = raw.constants.orbitRadii;
const angles: number[][] = raw.constants.orbitAnglesByOrbit;
/**
 * Groups are numbered from 1 (`PassiveTree.lua:268` indexes `self.groups[node.g]`, which the loader
 * builds 1-based), and null where a group no longer has nodes.
 */
const groups: Array<{ nodes: number[]; x: number; y: number } | null> = raw.groups;
const groupAt = (id: number) => groups[id - 1] ?? undefined;

const centres = new Map(
  groups.flatMap((group, index) => (group ? [[index + 1, { x: group.x, y: group.y }]] : [])),
);

const node = new Map<number, TreeNode>();
for (const [id, data] of Object.entries(raw.nodes) as Array<
  [
    string,
    Record<string, never> & {
      group?: number;
      orbit?: number;
      orbitIndex?: number;
      name?: string;
      ascendancyName?: string;
      connections?: Array<{ id: number; orbit: number }>;
    },
  ]
>) {
  const group = typeof data.group === "number" ? groupAt(data.group) : undefined;
  // A group with no nodes left cannot place a node, and the engine reports those as null.
  if (!group || typeof data.orbit !== "number" || typeof data.orbitIndex !== "number") continue;
  const angle = angles[data.orbit]![data.orbitIndex]!;
  const radius = orbitRadii[data.orbit]!;
  node.set(Number(id), {
    id: Number(id),
    name: data.name ?? "",
    type: "Normal",
    // Sine for x and minus cosine for y is PoB's convention, not atan2's.
    x: group.x + Math.sin(angle) * radius,
    y: group.y - Math.cos(angle) * radius,
    group: data.group!,
    orbit: data.orbit,
    orbitIndex: data.orbitIndex,
    stats: null,
    icon: null,
    effectImage: null,
    ascendancy: data.ascendancyName ?? null,
    notable: false,
    mastery: false,
    overlay: null,
  });
}

/** The links the engine sends: one per pair, carrying that connection's orbit offset. */
const links: Array<[number, number, number]> = [];
for (const [id, data] of Object.entries(raw.nodes) as Array<
  [string, { connections?: Array<{ id: number; orbit: number }> }]
>) {
  for (const connection of data.connections ?? []) {
    if (connection.id > Number(id)) links.push([Number(id), connection.id, connection.orbit]);
  }
}

const size = (name: string) => ({ width: name.includes("LineConnector") ? 1435 : 346, height: 29 });

describe.skipIf(!available)("the real tree", () => {
  it("has enough nodes and links to be worth checking", () => {
    expect(node.size).toBeGreaterThan(4000);
    expect(links.length).toBeGreaterThan(2000);
  });

  it("lands every link on both of its nodes", () => {
    let arcs = 0;
    let lines = 0;
    let missing = 0;
    for (const [from, to, orbit] of links) {
      const a = node.get(from);
      const b = node.get(to);
      if (!a || !b) continue;
      const shapes = linkShapes({ a, b, orbit, orbitRadii, centres, size });
      if (shapes.length === 0) {
        missing += 1;
        continue;
      }
      const ends: Array<{ x: number; y: number }> = [];
      for (const shape of shapes) {
        if (shape.kind === "line") {
          lines += 1;
          ends.push(shape.from, shape.to);
          continue;
        }
        arcs += 1;
        // Both nodes have to sit on the circle the arc is drawn on.
        for (const n of [a, b]) {
          expect(Math.hypot(n.x - shape.centre.x, n.y - shape.centre.y)).toBeCloseTo(
            orbitRadii[shape.orbit]!,
            0,
          );
        }
        const point = (angle: number) => ({
          x: shape.centre.x + Math.cos(angle) * shape.radius,
          y: shape.centre.y + Math.sin(angle) * shape.radius,
        });
        ends.push(point(shape.from), point(shape.from + shape.sweep));
      }
      // Each node has to be near some end of the drawn art, so the line meets the node frame.
      for (const n of [a, b]) {
        const best = Math.min(...ends.map((end) => Math.hypot(end.x - n.x, end.y - n.y)));
        expect(best).toBeLessThan(30);
      }
    }
    // The mix has to match the tree, or the drawing has quietly started picking one kind.
    expect(arcs).toBeGreaterThan(800);
    expect(lines).toBeGreaterThan(800);
    // A handful of ascendancy links have no art because their chord is wider than their orbit.
    // PoB draws a straight line for those, which is what this falls back to.
    expect(missing).toBeLessThan(10);
  });
});

describe.skipIf(!available)("the tree art", () => {
  it("names a plate for every class and ascendancy", () => {
    const plates: Plate[] = [];
    for (const cls of raw.classes) {
      expect(cls.background.image).toBeTruthy();
      plates.push(cls.background);
      for (const ascendancy of cls.ascendancies) {
        expect(ascendancy.background.image).toBeTruthy();
        plates.push(ascendancy.background);
      }
    }
    // Every class and ascendancy, each with a painting of its own. The count is the tree's own,
    // since a release adds ascendancies without this test knowing.
    expect(plates.length).toBe(
      raw.classes.length + raw.classes.reduce((sum, cls) => sum + cls.ascendancies.length, 0),
    );
    for (const plate of plates) {
      expect(plate.width).toBeGreaterThan(0);
      expect(plate.height).toBeGreaterThan(0);
    }
  });
});
