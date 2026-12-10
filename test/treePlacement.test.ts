import { describe, expect, it } from "vite-plus/test";
import { LATEST_TREE } from "./latestTree";

import { placement } from "../src/lib/treePlacement";
import type { TreeData, TreeNode } from "../src/core/pob/types";

const node = (over: Partial<TreeNode> & { id: number }): TreeNode => ({
  name: `node ${over.id}`,
  type: "Normal",
  x: 0,
  y: 0,
  group: 1,
  orbit: 0,
  orbitIndex: 0,
  stats: null,
  icon: null,
  effectImage: null,
  ascendancy: null,
  notable: false,
  mastery: false,
  recipe: null,
  overlay: null,
  ...over,
});

/** Two plain nodes at the middle, and one ascendancy cluster far to the right. */
const tree = (ascendClassName: string | null): TreeData =>
  ({
    className: "Ranger",
    ascendClassName,
    nodes: [
      node({ id: 1, x: -100, y: 0 }),
      node({ id: 2, x: 0, y: -100 }),
      node({ id: 3, x: 10_000, y: 0, group: 9, ascendancy: "Deadeye" }),
      node({ id: 4, x: 10_200, y: 0, group: 9, ascendancy: "Deadeye" }),
      node({ id: 5, x: -9_000, y: 5_000, group: 8, ascendancy: "Pathfinder" }),
    ],
    groups: [
      { id: 1, x: 0, y: 0, nodes: [1, 2], ascendancy: null },
      { id: 9, x: 10_100, y: 0, nodes: [3, 4], ascendancy: "Deadeye" },
      { id: 8, x: -9_000, y: 5_000, nodes: [5], ascendancy: "Pathfinder" },
    ],
    classes: [
      {
        name: "Ranger",
        id: 3,
        start: 1,
        plate: {
          image: "ClassesRanger",
          x: 0,
          y: 0,
          width: 1500,
          height: 1500,
          active: null,
          bg: null,
        },
        ascendancies: [],
      },
    ],
    links: [],
    constants: { orbitRadii: [0, 82], skillsPerOrbit: [1, 12] },
    allocated: [],
    treeVersion: LATEST_TREE,
  }) as unknown as TreeData;

describe("where the tree is drawn", () => {
  it("leaves the ordinary tree where it is", () => {
    const { at } = placement(tree("Deadeye"));
    expect(at.get(1)).toEqual({ x: -100, y: 0 });
    expect(at.get(2)).toEqual({ x: 0, y: -100 });
  });

  it("moves the chosen ascendancy onto the class plate", () => {
    const { at } = placement(tree("Deadeye"));
    // The cluster's own middle was (10_100, 0), so both its nodes shift left by that much.
    expect(at.get(3)).toEqual({ x: -100, y: 0 });
    expect(at.get(4)).toEqual({ x: 100, y: 0 });
  });

  it("drops the ascendancies that were not chosen", () => {
    const { at, nodes } = placement(tree("Deadeye"));
    expect(at.has(5)).toBe(false);
    expect(nodes.map((n) => n.id)).not.toContain(5);
  });

  it("shows no ascendancy at all when none is picked", () => {
    const { at } = placement(tree(null));
    expect([...at.keys()]).toEqual([1, 2]);
  });

  it("moves the group centre too, so ring links inside the cluster stay on it", () => {
    const { groups } = placement(tree("Deadeye"));
    expect(groups.get(9)).toEqual({ x: 0, y: 0 });
    // A group with no ascendancy in it is not moved.
    expect(groups.get(1)).toEqual({ x: 0, y: 0 });
  });
});
