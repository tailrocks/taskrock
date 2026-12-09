// Where the blocks of a canvas sit: layered left to right by what waits for what (dagre), with the outside neighbours in a gutter on each side.
// Pure: it reads a canvas and the sizes its blocks measured, and answers positions, so a drawing and its tests agree. No two boxes overlap.
import { Graph, layout } from "@dagrejs/dagre";
import { shownGhosts, type Canvas, type Ghost } from "./zoom-tree";

export interface Box {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}
export interface Size {
  readonly w: number;
  readonly h: number;
}
/** The width of a block and of an outside neighbour; the height is measured from what the block says, and a word that is wider than the block widens it. */
export const BLOCK_W = 280;
export const GHOST_W = 200;
const BLOCK_H = 190;
const GHOST_H = 84;
/** Room between ranks and between blocks of one rank: arrows run in it, and their labels sit on it. */
const RANK_GAP = 260;
const NODE_GAP = 80;
/** Blocks in a row stand closer: their arrows run over them, not between them. */
const ROW_GAP = 72;
/** Arcs over a row of blocks rise this far, and this much more for each block they pass. */
const ARC = 56;
const ARC_STEP = 44;
const GUTTER = 120;
const GHOST_GAP = 32;

export interface Placed {
  readonly boxes: ReadonlyMap<string, Box>;
  readonly bounds: Box;
  /** Every id in reading order: left to right by step, then top to bottom. */
  readonly reading: readonly string[];
  /** The blocks stand in one row in the plan's order, and arrows are arcs over (or, for a loop, under) them. */
  readonly row: boolean;
  /** The way each layered arrow runs between ranks, through free space (the layout routes it around the blocks); loops and arrows to outside neighbours have none. */
  readonly routes: ReadonlyMap<string, readonly Pt[]>;
}
export interface Pt {
  readonly x: number;
  readonly y: number;
}

const bounds = (boxes: Iterable<Box>): Box => {
  let l = Infinity;
  let t = Infinity;
  let r = -Infinity;
  let b = -Infinity;
  for (const x of boxes) {
    l = Math.min(l, x.x);
    t = Math.min(t, x.y);
    r = Math.max(r, x.x + x.w);
    b = Math.max(b, x.y + x.h);
  }
  return l === Infinity ? { x: 0, y: 0, w: 0, h: 0 } : { x: l, y: t, w: r - l, h: b - t };
};

type Sizes = ReadonlyMap<string, Size>;
const sizeOf = (sizes: Sizes, id: string, w: number, h: number): Size => {
  const m = sizes.get(id);
  // A measured block is as tall as what it says, no taller; only the width has a floor.
  return m ? { w: Math.max(w, m.w), h: m.h } : { w, h };
};

/** A gutter of ghosts: a column, ordered by where their neighbours sit, centred on them. */
function gutter(ghosts: readonly Ghost[], c: Canvas, boxes: ReadonlyMap<string, Box>, sizes: Sizes, edge: number, side: "left" | "right"): Map<string, Box> {
  const mid = (g: Ghost): number => {
    const ys = c.edges.flatMap((e) => (e.from === g.id ? [e.to] : e.to === g.id ? [e.from] : [])).flatMap((id) => {
      const b = boxes.get(id);
      return b ? [b.y + b.h / 2] : [];
    });
    return ys.length === 0 ? 0 : ys.reduce((a, b) => a + b, 0) / ys.length;
  };
  const sorted = [...ghosts].sort((a, b) => mid(a) - mid(b) || a.id.localeCompare(b.id));
  const dims = sorted.map((g) => sizeOf(sizes, g.id, GHOST_W, GHOST_H));
  const total = dims.reduce((a, d) => a + d.h, 0) + Math.max(0, sorted.length - 1) * GHOST_GAP;
  const middle = bounds(boxes.values());
  let y = middle.y + middle.h / 2 - total / 2;
  const out = new Map<string, Box>();
  sorted.forEach((g, i) => {
    const d = dims[i] ?? { w: GHOST_W, h: GHOST_H };
    out.set(g.id, { x: side === "left" ? edge - d.w : edge, y, w: d.w, h: d.h });
    y += d.h + GHOST_GAP;
  });
  return out;
}

/** The parts of the plan read left to right in the owner's order of priority, whatever waits for what: one row, with the arrows as arcs. */
function placeRow(c: Canvas, sizes: Sizes): Placed {
  let x = 0;
  const boxes = new Map<string, Box>();
  for (const b of c.drawn) {
    const d = sizeOf(sizes, b.id, BLOCK_W, BLOCK_H);
    boxes.set(b.id, { x, y: 0, w: d.w, h: d.h });
    x += d.w + ROW_GAP;
  }
  const loops = c.edges.some((e) => e.loop);
  const rise = ARC + ARC_STEP * Math.max(1, c.drawn.length - 1) + 24;
  const inner = bounds(boxes.values());
  return { boxes, row: true, routes: new Map(), reading: c.drawn.map((b) => b.id), bounds: { x: inner.x, y: inner.y - rise, w: inner.w, h: inner.h + rise + (loops ? rise : 0) } };
}

/**
 * Where the label of each routed arrow sits: on its own route, at the first place (the middles of its stretches, nearest the middle of the route first) where it
 * covers no block and no other label. Arrows that have no route get none.
 */
export function routeLabels(edges: readonly { readonly id: string; readonly label: string | null }[], placed: Placed): Map<string, Pt> {
  const out = new Map<string, Pt>();
  const taken: Box[] = [];
  const blocks = [...placed.boxes.values()];
  for (const e of edges) {
    const route = placed.routes.get(e.id);
    if (!route || e.label === null) continue;
    const centre = route[Math.floor(route.length / 2)] ?? { x: 0, y: 0 };
    // Every stretch is a curve that leaves and arrives level: its points, nearest the middle of the route first.
    const spots = route.slice(1).flatMap((p, i) => STRETCH.map((t) => along(route[i] ?? p, p, t))).sort((p, q) => Math.hypot(p.x - centre.x, p.y - centre.y) - Math.hypot(q.x - centre.x, q.y - centre.y));
    const text = e.label;
    const free = spots.find((p) => {
      const box = labelBox(text, p.x, p.y);
      return !blocks.some((b) => hit(b, box)) && !taken.some((t) => hit(t, box));
    });
    const at = free ?? spots[0] ?? centre;
    taken.push(labelBox(text, at.x, at.y));
    out.set(e.id, at);
  }
  return out;
}

/** One arrow over (or, for a loop, under) a row of blocks: its two ends along the row, how far it rises, and where along it the label sits (0 to 1). */
export interface Arc {
  readonly x1: number;
  readonly x2: number;
  readonly y: number;
  readonly h: number;
  readonly below: boolean;
  readonly lt: number;
}
export interface ArcEdge {
  readonly id: string;
  readonly from: string;
  readonly to: string;
  readonly loop: boolean;
  /** The words on its label, or null when it has none. */
  readonly label: string | null;
}
/** A label is about this big on screen, and the canvas draws it larger far out; the places are chosen for the size it has when the whole row is in view. */
const LABEL_SCALE = 2.2;
const LABEL_STEPS = [0.5, 0.42, 0.58, 0.34, 0.66, 0.26, 0.74, 0.18, 0.82, 0.12, 0.88] as const;
const labelBox = (text: string, cx: number, cy: number): Box => {
  const w = (text.length * 6.8 + 22) * LABEL_SCALE;
  const h = 26 * LABEL_SCALE;
  return { x: cx - w / 2, y: cy - h / 2, w, h };
};
/** The point `t` of the way along a curve from `a` to `b` that leaves and arrives level (what the island draws between two points of a route). */
const along = (a: Pt, b: Pt, t: number): Pt => {
  return { x: a.x + (b.x - a.x) * (1.5 * t - 1.5 * t * t + t ** 3), y: a.y + (b.y - a.y) * (3 * t * t - 2 * t ** 3) };
};
const STRETCH = [0.5, 0.4, 0.6, 0.3, 0.7, 0.2, 0.8, 0.1, 0.9] as const;
const hit = (a: Box, b: Box): boolean => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/**
 * The arcs of a row: each rises as high as the blocks it passes, ends of arrows on one block are spread along it in the order of the blocks they come from
 * (so none crosses at the block), and each label sits at the first place along its own arrow where it touches no other label.
 */
export function arcsOf(edges: readonly ArcEdge[], placed: Placed): Map<string, Arc> {
  const at = (id: string): number => placed.reading.indexOf(id);
  const side = (below: boolean): ArcEdge[] => edges.filter((e) => e.loop === below && placed.boxes.has(e.from) && placed.boxes.has(e.to));
  const out = new Map<string, Arc>();
  const drawn: { readonly box: Box }[] = [];
  for (const below of [false, true]) {
    const list = side(below);
    // The ends on each block: sorted by where the other end is, so arrows that go left leave from the left.
    const slots = new Map<string, number>();
    const spread = new Map<string, number>();
    for (const id of new Set(list.flatMap((e) => [e.from, e.to]))) {
      const mine = list.filter((e) => e.from === id || e.to === id).sort((p, q) => at(p.from === id ? p.to : p.from) - at(q.from === id ? q.to : q.from) || p.id.localeCompare(q.id));
      mine.forEach((e, k) => slots.set(`${e.id}|${id}`, k));
      spread.set(id, mine.length);
    }
    const end = (e: ArcEdge, id: string): number => {
      const b = placed.boxes.get(id) ?? { x: 0, y: 0, w: 0, h: 0 };
      const n = spread.get(id) ?? 1;
      return b.x + b.w * (0.2 + (0.6 * ((slots.get(`${e.id}|${id}`) ?? 0) + 0.5)) / n);
    };
    const made = list.map((e) => {
      const a = placed.boxes.get(e.from) ?? { x: 0, y: 0, w: 0, h: 0 };
      const passed = Math.max(1, Math.abs(at(e.to) - at(e.from)));
      return { e, arc: { x1: end(e, e.from), x2: end(e, e.to), y: below ? a.y + a.h : a.y, h: 56 + 44 * passed, below, lt: 0.5 } satisfies Arc, passed };
    });
    // Outer arrows (the long ones) place their labels first, so the short ones find room around them.
    for (const m of [...made].sort((p, q) => q.passed - p.passed || p.e.id.localeCompare(q.e.id))) {
      const dir = below ? 1 : -1;
      let lt = 0.5;
      if (m.e.label !== null) {
        const text = m.e.label;
        const spot = (t: number): Box => labelBox(text, m.arc.x1 * (1 - t) ** 3 + 3 * m.arc.x1 * (1 - t) ** 2 * t + 3 * m.arc.x2 * (1 - t) * t ** 2 + m.arc.x2 * t ** 3, m.arc.y + dir * m.arc.h * (3 * (1 - t) ** 2 * t + 3 * (1 - t) * t ** 2));
        const free = LABEL_STEPS.find((t) => !drawn.some((d) => hit(d.box, spot(t))));
        lt = free ?? 0.5;
        drawn.push({ box: spot(lt) });
      }
      out.set(m.e.id, { ...m.arc, lt });
    }
  }
  return out;
}

export function placeCanvas(c: Canvas, sizes: Sizes = new Map()): Placed {
  if (c.node.level === "plan") return placeRow(c, sizes);
  const g = new Graph();
  g.setGraph({ rankdir: "LR", nodesep: NODE_GAP, ranksep: RANK_GAP, marginx: 0, marginy: 0 });
  g.setDefaultEdgeLabel(() => ({}));
  const ids = new Set(c.drawn.map((b) => b.id));
  const dims = new Map(c.drawn.map((b): [string, Size] => [b.id, sizeOf(sizes, b.id, BLOCK_W, BLOCK_H)]));
  for (const [id, d] of dims) g.setNode(id, { width: d.w, height: d.h });
  // Loops run backwards against the order, so they stay out of the layering; the other arrows decide the ranks.
  const layered = c.edges.filter((e) => !e.loop && ids.has(e.from) && ids.has(e.to));
  for (const e of layered) g.setEdge(e.from, e.to, { weight: Math.max(1, Math.round(Math.log2(1 + e.waiting))) });
  layout(g);
  const boxes = new Map<string, Box>();
  for (const [id, d] of dims) {
    const n = g.node(id);
    boxes.set(id, { x: n.x - d.w / 2, y: n.y - d.h / 2, w: d.w, h: d.h });
  }
  const routes = new Map(layered.flatMap((e) => {
    const pts: readonly Pt[] | undefined = g.edge(e.from, e.to)?.points;
    return pts && pts.length >= 2 ? [[e.id, pts.map((p) => ({ x: p.x, y: p.y }))] as const] : [];
  }));
  const { shown } = shownGhosts(c);
  const inner = bounds(boxes.values());
  const before = gutter(shown.filter((x) => x.side === "before"), c, boxes, sizes, inner.x - GUTTER, "left");
  const after = gutter(shown.filter((x) => x.side === "after"), c, boxes, sizes, inner.x + inner.w + GUTTER, "right");
  const all = new Map([...boxes, ...before, ...after]);
  const reading = [...all].sort(([, a], [, b]) => a.x - b.x || a.y - b.y).map(([id]) => id);
  return { boxes: all, bounds: bounds(all.values()), reading, row: false, routes };
}
