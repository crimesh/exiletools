import type { TreeData, TreeNode } from "../../src/core/pob/types";

import type { Point } from "./connectors";

/** PoB draws ascendancy clusters far out because their paintings are buttons. The chosen cluster
 *  moves onto the class plate and the rest are left out. */
export interface Placement {
  /** Drawable nodes, at the position they are drawn. */
  nodes: TreeNode[];
  /** Node ids to their drawn position, for anything that holds its own copy. */
  at: Map<number, Point>;
  /** Group centres to bend links around, moved wherever their cluster moved. */
  groups: Map<number, Point>;
}

export function placement(tree: TreeData): Placement {
  const chosen = tree.ascendClassName;
  const mine = tree.nodes.filter((node) => node.ascendancy !== null && node.ascendancy === chosen);

  // The class plate is the middle of the tree: every class's is centred on the origin.
  const cls = tree.classes.find((entry) => entry.name === tree.className);
  const middle = cls?.plate ? { x: cls.plate.x, y: cls.plate.y } : { x: 0, y: 0 };

  // Centre the cluster's middle on the plate, not its start node: the start sits on the rim.
  let dx = 0;
  let dy = 0;
  if (mine.length > 0) {
    const count = mine.length;
    const cx = mine.reduce((sum, node) => sum + node.x, 0) / count;
    const cy = mine.reduce((sum, node) => sum + node.y, 0) / count;
    dx = middle.x - cx;
    dy = middle.y - cy;
  }

  const nodes: TreeNode[] = [];
  const at = new Map<number, Point>();
  const moved = new Set<number>();
  for (const node of tree.nodes) {
    const keep = node.ascendancy === null || (chosen !== null && node.ascendancy === chosen);
    if (!keep) continue;
    const away = node.ascendancy !== null;
    const x = away ? node.x + dx : node.x;
    const y = away ? node.y + dy : node.y;
    nodes.push(away ? { ...node, x, y } : node);
    at.set(node.id, { x, y });
    if (away && node.group !== null) moved.add(node.group);
  }

  const groups = new Map<number, Point>();
  for (const group of tree.groups) {
    groups.set(
      group.id,
      moved.has(group.id) ? { x: group.x + dx, y: group.y + dy } : { x: group.x, y: group.y },
    );
  }

  return { nodes, at, groups };
}
