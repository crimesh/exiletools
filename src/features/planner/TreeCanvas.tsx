import { useCallback, useEffect, useRef, useState } from "react";
import type { TreeData, TreeNode } from "../../../src/core/pob/types";
import { loadTreeArt, type ConnectorArt, type TreeArt, type Sprite } from "../../lib/treeArt";
import { linkShapes, type Shape } from "../../lib/connectors";
import { placement } from "../../lib/treePlacement";

/** Drawn per frame in world coords, culled to the viewport, no offscreen layer: the tree is
 *  ~49,000 units across. Without art the same geometry draws as circles. */

const COLORS = {
  normal: "#8a8a8a",
  notable: "#c8a35a",
  keystone: "#d2694a",
  mastery: "#9b7fd4",
  jewel: "#4a9d8a",
  ascendancy: "#5a8ec8",
  allocated: "#e8c07a",
  hover: "#ffffff",
  link: "#3a3a42",
} as const;

function colorOf(node: TreeNode, allocated: boolean): string {
  if (allocated) return COLORS.allocated;
  if (node.type === "Mastery") return COLORS.mastery;
  if (node.type === "Keystone") return COLORS.keystone;
  if (node.type === "Socket" || node.type === "JewelSocket") return COLORS.jewel;
  if (node.type === "AscendClassStart" || node.ascendancy) return COLORS.ascendancy;
  if (node.notable) return COLORS.notable;
  return COLORS.normal;
}

const RADIUS = 26; // world units, generous so small nodes stay clickable

/** One connector: a strip along a line, or a clipped quarter-circle tile. One drawImage each. */
function paintConnector(ctx: CanvasRenderingContext2D, sp: ConnectorArt, shape: Shape) {
  ctx.save();
  if (shape.kind === "line") {
    const dx = shape.to.x - shape.from.x;
    const dy = shape.to.y - shape.from.y;
    ctx.translate(shape.from.x, shape.from.y);
    ctx.rotate(Math.atan2(dy, dx));
    // One art pixel is one world unit, so the strip is cropped to the length, not squeezed.
    const length = Math.hypot(dx, dy);
    ctx.drawImage(
      sp.image,
      0,
      0,
      Math.min(length, sp.width),
      sp.height,
      0,
      -sp.height / 2,
      length,
      sp.height,
    );
  } else {
    // The tile's circle sits on its bottom-right corner.
    ctx.translate(shape.centre.x, shape.centre.y);
    // Clip the wedge, then half a turn so the tile's own quarter lands inside it.
    ctx.rotate(shape.from);
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.arc(0, 0, Math.hypot(sp.width, sp.height), 0, shape.sweep);
    ctx.closePath();
    ctx.clip();
    ctx.rotate(Math.PI);
    ctx.drawImage(sp.image, -sp.width, -sp.height, sp.width, sp.height);
  }
  ctx.restore();
}

/** Overlay state to frame sprite, from `nodeOverlay` in PoB's PassiveTree.lua. */
const FRAME_BY_STATE = {
  Normal: { normal: "PSSkillFrame", path: "PSSkillFrameHighlighted", alloc: "PSSkillFrameActive" },
  Notable: {
    normal: "NotableFrameUnallocated",
    path: "NotableFrameCanAllocate",
    alloc: "NotableFrameAllocated",
  },
  Keystone: {
    normal: "KeystoneFrameUnallocated",
    path: "KeystoneFrameCanAllocate",
    alloc: "KeystoneFrameAllocated",
  },
  Socket: {
    normal: "JewelFrameUnallocated",
    path: "JewelFrameCanAllocate",
    alloc: "JewelFrameAllocated",
  },
} as const;

/** Order matters, PoB tests ascendancy before Notable. */
function nodeSizes(node: TreeNode): { overlay: number; icon: number; effect: number } {
  if (node.type === "Keystone") return { overlay: 120, icon: 82, effect: 380 };
  // Half size, and before the ascendancy branch below.
  if (node.type === "AscendClassStart") return { overlay: 24, icon: 16, effect: 380 };
  if (node.ascendancy) return { overlay: 100, icon: 54, effect: 0 };
  if (node.type === "Notable") return { overlay: 80, icon: 54, effect: 380 };
  if (node.type === "Socket" || node.type === "JewelSocket")
    return { overlay: 76, icon: 76, effect: 0 };
  if (node.type === "OnlyImage") return { overlay: 0, icon: 0, effect: 380 };
  return { overlay: 54, icon: 37, effect: 0 };
}

export interface TreeCanvasProps {
  tree: TreeData;
  allocated: ReadonlySet<number>;
  /** A node to centre on, set from the search box. */
  focus?: number | undefined;
  onAllocate: (id: number) => void;
  onDeallocate: (id: number) => void;
  onHover?: (node: TreeNode | undefined) => void;
  /** Overlaid on the canvas box, a tooltip here cannot shift the tree. */
  children?: React.ReactNode;
}

/** PoB's opening zoom, a 54-unit frame at ~33px, its size in game. */
const OPEN_SCALE = 0.62;

export function TreeCanvas({
  tree,
  allocated,
  focus,
  onAllocate,
  onDeallocate,
  onHover,
  children,
}: TreeCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [view, setView] = useState({ x: 0, y: 0, scale: OPEN_SCALE });
  const [hovered, setHovered] = useState<number | undefined>(undefined);
  const [art, setArt] = useState<TreeArt | undefined>(undefined);
  const dragRef = useRef<{ x: number; y: number; viewX: number; viewY: number } | undefined>(
    undefined,
  );

  const byId = useRef<Map<number, TreeNode>>(new Map());
  /** The nodes that get drawn, at the place they are drawn. */
  const shown = useRef<TreeNode[]>([]);
  const bounds = useRef({ minX: 0, minY: 0, maxX: 0, maxY: 0 });
  const centres = useRef<Map<number, { x: number; y: number }>>(new Map());

  useEffect(() => {
    // Only the chosen ascendancy cluster is kept, moved to the middle.
    // Drawing, hit-testing and fit all work from these positions.
    const drawn = placement(tree);
    const nodes = drawn.nodes;
    shown.current = nodes;
    byId.current = new Map(nodes.map((node) => [node.id, node]));
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const node of nodes) {
      if (node.x < minX) minX = node.x;
      if (node.y < minY) minY = node.y;
      if (node.x > maxX) maxX = node.x;
      if (node.y > maxY) maxY = node.y;
    }
    bounds.current = { minX, minY, maxX, maxY };
    centres.current = drawn.groups;
  }, [tree]);

  const centre = useCallback((node: TreeNode, scale: number) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    setView({
      scale,
      x: canvas.clientWidth / 2 - node.x * scale,
      y: canvas.clientHeight / 2 - node.y * scale,
    });
  }, []);

  const fit = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const { minX, minY, maxX, maxY } = bounds.current;
    const width = maxX - minX;
    const height = maxY - minY;
    if (width <= 0 || height <= 0) return;
    const scale = Math.min(
      canvas.clientWidth / (width + 400),
      canvas.clientHeight / (height + 400),
    );
    setView({
      scale,
      x: canvas.clientWidth / 2 - ((minX + maxX) / 2) * scale,
      y: canvas.clientHeight / 2 - ((minY + maxY) / 2) * scale,
    });
  }, []);

  // Open on the allocated part, not the whole tree.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const first = allocated.values().next().value;
    const anchor = first === undefined ? undefined : byId.current.get(first);
    if (anchor) centre(anchor, OPEN_SCALE);
    else fit();
    // A new tree only, later allocations must not move the view.
  }, [tree]);

  const zoomBy = (factor: number) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const px = canvas.clientWidth / 2;
    const py = canvas.clientHeight / 2;
    const scale = Math.min(2, Math.max(0.08, view.scale * factor));
    const k = scale / view.scale;
    setView({ scale, x: px - (px - view.x) * k, y: py - (py - view.y) * k });
  };

  // Centre a searched node, otherwise a 3,000-node tree is unfindable by eye.
  useEffect(() => {
    const canvas = canvasRef.current;
    const node = focus === undefined ? undefined : byId.current.get(focus);
    if (!canvas || !node) return;
    const scale = OPEN_SCALE;
    setView({
      scale,
      x: canvas.clientWidth / 2 - node.x * scale,
      y: canvas.clientHeight / 2 - node.y * scale,
    });
  }, [focus]);

  useEffect(() => {
    let cancelled = false;
    void loadTreeArt().then((loaded) => {
      if (!cancelled && loaded) setArt(loaded);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  /** Links, then nodes, then hover. */
  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;

    const dpr = window.devicePixelRatio || 1;
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    if (canvas.width !== Math.round(width * dpr) || canvas.height !== Math.round(height * dpr)) {
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
    }

    const { scale } = view;
    const left = -view.x / scale;
    const top = -view.y / scale;
    const right = left + width / scale;
    const bottom = top + height / scale;
    // Node art extends past its centre, so grow the viewport a little.
    const margin = 160;
    const visible = (x: number, y: number) =>
      x >= left - margin && x <= right + margin && y >= top - margin && y <= bottom + margin;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = "#14100d";
    ctx.fillRect(0, 0, width, height);

    // Fixed screen size, paper under the tree. PoB tiles every 100px of screen, hence the grain.
    const backdrop = art?.art("Background2")?.image;
    if (backdrop) {
      const tile = 100;
      const ox = (((view.x % tile) + tile) % tile) - tile;
      const oy = (((view.y % tile) + tile) % tile) - tile;
      for (let x = ox; x < width; x += tile)
        for (let y = oy; y < height; y += tile) ctx.drawImage(backdrop, x, y, tile, tile);
    }
    ctx.setTransform(dpr * scale, 0, 0, dpr * scale, dpr * view.x, dpr * view.y);

    // The class painting sits under everything, its marker turned toward the start node.
    const currentClass = tree.classes.find((cls) => cls.name === tree.className);
    const ascendancy = currentClass?.ascendancies.find(
      (entry) => entry.name === tree.ascendClassName,
    );
    const plate = currentClass?.plate;
    // Plates are 3000 units across, skip the ones off screen.
    const shows = (x: number, y: number, half: number) =>
      x + half >= left && x - half <= right && y + half >= top && y - half <= bottom;
    // A chosen ascendancy repaints the centre in its art, on the class plate's spot.
    const plateArt =
      plate && shows(plate.x, plate.y, plate.width)
        ? art?.art(ascendancy?.plate?.image ?? plate.image)
        : undefined;
    if (plate && plateArt) {
      const start = currentClass ? byId.current.get(currentClass.start) : undefined;
      const marker = plate.active ? art?.art("BGTreeActive") : undefined;
      if (marker && plate.active) {
        // The marker points up in the art, so a quarter turn aims it at the start node.
        const angle =
          Math.PI / 2 +
          Math.atan2((start?.y ?? plate.y) - plate.y, (start?.x ?? plate.x) - plate.x);
        ctx.save();
        ctx.translate(plate.x, plate.y);
        ctx.rotate(angle);
        ctx.drawImage(
          marker.image,
          -plate.active.width,
          -plate.active.height,
          plate.active.width * 2,
          plate.active.height * 2,
        );
        ctx.restore();
      }
      // PoB's asset rects are half-extents, so every draw is centred and twice the size.
      ctx.drawImage(
        plateArt.image,
        plate.x - plate.width,
        plate.y - plate.height,
        plate.width * 2,
        plate.height * 2,
      );
      const ring = plate.bg ? art?.art("BGTree") : undefined;
      if (ring && plate.bg) {
        ctx.drawImage(
          ring.image,
          plate.x - plate.bg.width,
          plate.y - plate.bg.height,
          plate.bg.width * 2,
          plate.bg.height * 2,
        );
      }
    }
    // Connectors first, so node art covers their ends. Without art they stroke as plain lines.
    const plain = !art?.connector("CharacterLineConnectorNormal");
    if (plain) {
      ctx.strokeStyle = COLORS.link;
      ctx.lineWidth = Math.max(6, 2 / scale);
      ctx.beginPath();
    }

    for (const [from, to, orbit] of tree.links ?? []) {
      const a = byId.current.get(from);
      const b = byId.current.get(to);
      if (!a || !b) continue;
      if (!visible(a.x, a.y) && !visible(b.x, b.y)) continue;
      if (plain) {
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        continue;
      }
      // Hovered links light up, both ends allocated is the bright one.
      const suffix =
        a.id === hovered || b.id === hovered
          ? "Intermediate"
          : allocated.has(a.id) && allocated.has(b.id)
            ? "Active"
            : "Normal";
      // Every asset name ends in its state, the geometry is identical.
      const shapes = linkShapes({
        a,
        b,
        orbit,
        orbitRadii: tree.constants.orbitRadii,
        centres: centres.current,
        size: (name) => art?.connector(`${name}${suffix}`),
      });
      for (const shape of shapes) {
        const stem = shape.kind === "line" ? "LineConnector" : `Orbit${shape.orbit}`;
        const sp = art?.connector(`${shape.art}${stem}${suffix}`);
        if (!sp) continue;
        paintConnector(ctx, sp, shape);
      }
    }
    if (plain) ctx.stroke();

    const drawSprite = (sp: Sprite, node: TreeNode, size: number) =>
      ctx.drawImage(
        sp.image,
        sp.sx,
        sp.sy,
        sp.sw,
        sp.sh,
        node.x - size / 2,
        node.y - size / 2,
        size,
        size,
      );

    // An ascendancy node names its own frames, everything else uses its type's.
    const frameNames = (node: TreeNode) =>
      node.overlay ??
      FRAME_BY_STATE[node.type as keyof typeof FRAME_BY_STATE] ??
      FRAME_BY_STATE.Normal;

    const drawNode = (node: TreeNode) => {
      const overlay = frameNames(node);
      const state = allocated.has(node.id) ? "alloc" : node.id === hovered ? "path" : "normal";
      const frame = art ? art.frame(overlay[state]) : undefined;
      const sizes = nodeSizes(node);
      const icon = art && node.icon ? art.icon(node.icon) : undefined;
      const effect = art && node.effectImage ? art.icon(node.effectImage) : undefined;

      // A mastery's background pattern, faint when unallocated.
      if (effect) {
        ctx.globalAlpha = state === "alloc" ? 1 : 0.15;
        drawSprite(effect, node, sizes.effect);
        ctx.globalAlpha = 1;
      }

      // Icon before frame: the frame is a ring, drawn over it to round the corners.
      if (icon) drawSprite(icon, node, sizes.icon);

      if (frame) drawSprite(frame, node, sizes.overlay);
      else if (state !== "normal") {
        ctx.fillStyle = state === "alloc" ? COLORS.allocated : COLORS.hover;
        ctx.beginPath();
        ctx.arc(node.x, node.y, RADIUS * (node.notable ? 1.9 : 1.3), 0, Math.PI * 2);
        ctx.fill();
      }
      if (!icon && !effect) {
        ctx.fillStyle = colorOf(node, allocated.has(node.id));
        ctx.beginPath();
        ctx.arc(node.x, node.y, RADIUS * (node.notable ? 1.9 : 1.3), 0, Math.PI * 2);
        ctx.fill();
      }
    };

    for (const node of shown.current) {
      if (visible(node.x, node.y)) drawNode(node);
    }

    if (hovered !== undefined) {
      const node = byId.current.get(hovered);
      if (node) {
        ctx.strokeStyle = COLORS.hover;
        ctx.lineWidth = 4 / Math.max(scale, 0.02);
        ctx.beginPath();
        ctx.arc(node.x, node.y, RADIUS * (node.notable ? 2.2 : 1.7), 0, Math.PI * 2);
        ctx.stroke();
      }
    }
  }, [view, allocated, hovered, art, tree]);

  /** Screen → world. */
  const toWorld = useCallback(
    (clientX: number, clientY: number) => {
      const rect = canvasRef.current?.getBoundingClientRect();
      if (!rect) return { x: 0, y: 0 };
      return {
        x: (clientX - rect.left - view.x) / view.scale,
        y: (clientY - rect.top - view.y) / view.scale,
      };
    },
    [view],
  );

  const nodeAt = useCallback(
    (clientX: number, clientY: number): TreeNode | undefined => {
      const world = toWorld(clientX, clientY);
      let best: TreeNode | undefined;
      let bestDist = Infinity;
      for (const node of shown.current) {
        const dx = node.x - world.x;
        const dy = node.y - world.y;
        const dist = dx * dx + dy * dy;
        if (dist < bestDist) {
          bestDist = dist;
          best = node;
        }
      }
      // 26 world units of slack, squared, matching the drawn radius.
      return bestDist <= (RADIUS * 2) ** 2 ? best : undefined;
    },
    [toWorld],
  );

  // React's wheel listener is passive: one native listener with { passive: false } owns it.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const rect = canvas.getBoundingClientRect();
      const px = event.clientX - rect.left;
      const py = event.clientY - rect.top;
      const factor = Math.exp(-event.deltaY * 0.0018);
      setView((v) => {
        const scale = Math.min(2, Math.max(0.08, v.scale * factor));
        const k = scale / v.scale;
        return { scale, x: px - (px - v.x) * k, y: py - (py - v.y) * k };
      });
    };
    canvas.addEventListener("wheel", onWheel, { passive: false });
    return () => canvas.removeEventListener("wheel", onWheel);
  }, []);

  return (
    <div className="tree-canvas-wrap">
      <canvas
        ref={canvasRef}
        className="tree-canvas"
        style={{ width: "100%", height: "100%" }}
        onPointerDown={(event) => {
          dragRef.current = { x: event.clientX, y: event.clientY, viewX: view.x, viewY: view.y };
          event.currentTarget.setPointerCapture(event.pointerId);
        }}
        onPointerMove={(event) => {
          if (dragRef.current) {
            const drag = dragRef.current;
            setView((v) => ({
              ...v,
              x: drag.viewX + (event.clientX - drag.x),
              y: drag.viewY + (event.clientY - drag.y),
            }));
            return;
          }
          const node = nodeAt(event.clientX, event.clientY);
          const id = node?.id;
          if (id !== hovered) {
            setHovered(id);
            onHover?.(node);
          }
        }}
        onPointerUp={(event) => {
          const drag = dragRef.current;
          dragRef.current = undefined;
          if (!drag) return;
          const moved = Math.hypot(event.clientX - drag.x, event.clientY - drag.y);
          if (moved > 4) return; // a drag, not a click
          const node = nodeAt(event.clientX, event.clientY);
          if (!node) return;
          if (allocated.has(node.id)) onDeallocate(node.id);
          else onAllocate(node.id);
        }}
        onPointerLeave={() => {
          dragRef.current = undefined;
          setHovered(undefined);
          onHover?.(undefined);
        }}
      />
      {children}
      <div className="tree-controls">
        <button onClick={() => zoomBy(1.25)} title="zoom in">
          +
        </button>
        <button onClick={() => zoomBy(0.8)} title="zoom out">
          −
        </button>
        <button onClick={fit} title="fit the whole tree">
          fit
        </button>
      </div>
    </div>
  );
}
