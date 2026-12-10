// The zoomable map's model: the plan as a tree (plan, part, area, task group), and the canvas each node opens. Pure: no DOM, no view.
// A part is a step of the plan, an area is the product a part's epics belong to, a task group is one epic inside one part, and the
// tasks under a task group are the board. The Plan chart groups a part into the same areas (`areasOfPart`), so both pages agree.
import { isOwner, longestChain, type MapData, type Slice, type Wave } from "./mapdata";
import type { Issue } from "./model";
import type { MapAt } from "./router";

export type Level = "plan" | "part" | "area" | "group";

export interface ZNode {
  /** Unique in the tree and stable: "plan", a part's id ("W1"), "W1/first", or a task group's ask id ("group/W1/01-first/A3"). */
  readonly id: string;
  readonly level: Level;
  readonly title: string;
  /** The plain name: an area without "itself", the others as the title. The Plan chart names areas the same way. */
  readonly name: string;
  /** What this node achieves, in one line; empty when the plan has no words for it. */
  readonly line: string;
  readonly children: readonly ZNode[];
  /** Every task under it, in plan order. */
  readonly tasks: readonly Issue[];
  /** Every issue it holds, the ids a review of it covers. */
  readonly issueIds: readonly string[];
  /** The name an ask uses: a part or a task group; null for an area and the plan, which have no ask of their own. */
  readonly reviewId: string | null;
  readonly hue: number | null;
  readonly part: Wave | null;
  readonly slice: Slice | null;
  /** The first dependency step of its tasks: blocks are laid out in this order. */
  readonly step: number;
  /** The tasks only the owner can do. */
  readonly yours: number;
  /** True for a task group that holds a task of the part's longest chain. */
  readonly onPath: boolean;
  /** Part only: the name of the single area that was folded into it, when the part has just one. */
  readonly foldedArea: string | null;
}

export interface Tree {
  readonly root: ZNode;
  readonly byId: ReadonlyMap<string, ZNode>;
  readonly parentOf: (n: ZNode) => ZNode | null;
  /** The task group of every task. */
  readonly groupOf: ReadonlyMap<string, ZNode>;
}

/** The words the tree needs from the plan's story; the caller owns the fallbacks. */
export interface Words {
  readonly proposal: string;
  /** Plan (the product's folder) to the area's plain name. */
  readonly areas: Readonly<Record<string, string>>;
  readonly partName: (w: Wave) => string;
  readonly partLine: (w: Wave) => string;
  /** The plan's own sentence for an area, by its lower-case name. */
  readonly areaTexts: ReadonlyMap<string, string>;
}

const areaNameOf = (D: Pick<MapData, "productOf">, areas: Readonly<Record<string, string>>, plan: string): string => areas[plan] ?? D.productOf(plan).name;
/** An area that is the part's own product reads "<Part> itself"; the Plan chart and the map say it the same way. */
export const areaLabel = (area: string, part: string): string => (area === part ? `${part} itself` : area);

const slugOf = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "area";

/** The areas of one part with their tasks, in first-seen order: the one grouping the map and the Plan chart share. */
export function areasOfPart(D: Pick<MapData, "productOf">, areas: Readonly<Record<string, string>>, w: Wave): { readonly name: string; readonly tasks: readonly Issue[]; readonly slices: readonly Slice[] }[] {
  const m = new Map<string, { name: string; tasks: Issue[]; slices: Slice[] }>();
  for (const s of w.slices) {
    const name = areaNameOf(D, areas, s.epic.plan);
    const a = m.get(name) ?? { name, tasks: [], slices: [] };
    a.tasks.push(...s.tasks);
    a.slices.push(s);
    m.set(name, a);
  }
  return [...m.values()];
}

const sum = (xs: readonly number[]): number => xs.reduce((a, b) => a + b, 0);

export function buildTree(D: MapData, words: Words): Tree {
  const stepOf = (ts: readonly Issue[]): number => (ts.length === 0 ? Infinity : Math.min(...ts.map((t) => D.steps.of.get(t.id) ?? 1)));
  const byOrder = (a: { step: number; tasks: readonly Issue[] }, b: { step: number; tasks: readonly Issue[] }): number => a.step - b.step || b.tasks.length - a.tasks.length;
  const groupOf = new Map<string, ZNode>();
  const parentOf = new Map<ZNode, ZNode>();
  const byId = new Map<string, ZNode>();
  const make = (n: Omit<ZNode, "step" | "yours" | "onPath" | "foldedArea"> & Partial<Pick<ZNode, "onPath" | "foldedArea">>): ZNode => {
    const node: ZNode = { onPath: false, foldedArea: null, ...n, step: stepOf(n.tasks), yours: n.tasks.filter(isOwner).length };
    byId.set(node.id, node);
    for (const c of n.children) parentOf.set(c, node);
    return node;
  };
  const parts = D.waves.map((w): ZNode => {
    const name = words.partName(w);
    const path = new Set(longestChain(w.tasks, D.needs).map((t) => t.id));
    const group = (s: Slice): ZNode => {
      const g = make({ id: s.reviewId, level: "group", title: s.label, name: s.label, line: s.line, children: [], tasks: s.tasks, issueIds: s.issueIds, reviewId: s.reviewId, hue: w.hue, part: w, slice: s, onPath: s.tasks.some((t) => path.has(t.id)) });
      for (const t of s.tasks) groupOf.set(t.id, g);
      return g;
    };
    const areas = areasOfPart(D, words.areas, w).map((a) => ({ ...a, step: stepOf(a.tasks), slug: slugOf(a.name) }));
    const groupsOf = (slices: readonly Slice[]): ZNode[] => slices.map(group).sort(byOrder);
    // A part with one area has no area level: its canvas is the groups.
    const only = areas.length === 1 ? areas[0] : undefined;
    if (only) return make({ id: w.id, level: "part", title: name, name, line: words.partLine(w), children: groupsOf(only.slices), tasks: w.tasks, issueIds: w.issueIds, reviewId: w.reviewId, hue: w.hue, part: w, slice: null, foldedArea: slugOf(only.name) });
    const used = new Set<string>();
    const nodes = areas
      .sort((a, b) => Number(b.name === name) - Number(a.name === name) || byOrder(a, b))
      .map((a): ZNode => {
        let slug = a.slug;
        for (let n = 2; used.has(slug); n++) slug = `${a.slug}-${n}`;
        used.add(slug);
        const kids = groupsOf(a.slices);
        return make({ id: `${w.id}/${slug}`, level: "area", title: areaLabel(a.name, name), name: a.name, line: words.areaTexts.get(a.name.toLowerCase()) ?? "", children: kids, tasks: a.tasks, issueIds: [...new Set(kids.flatMap((k) => k.issueIds))], reviewId: null, hue: w.hue, part: w, slice: null });
      });
    return make({ id: w.id, level: "part", title: name, name, line: words.partLine(w), children: nodes, tasks: w.tasks, issueIds: w.issueIds, reviewId: w.reviewId, hue: w.hue, part: w, slice: null });
  });
  const root = make({ id: "plan", level: "plan", title: "Whole plan", name: "Whole plan", line: words.proposal, children: parts, tasks: parts.flatMap((p) => p.tasks), issueIds: D.allIssueIds, reviewId: null, hue: null, part: null, slice: null });
  return { root, byId, parentOf: (n) => parentOf.get(n) ?? null, groupOf };
}

// ---- where a node is, and what its address shows
/** The nodes from the plan down to `n`, both included. */
export function chainOf(tree: Tree, n: ZNode): ZNode[] {
  const out: ZNode[] = [];
  for (let c: ZNode | null = n; c; c = tree.parentOf(c)) out.unshift(c);
  return out;
}

/** The node an address leads to: a node with one child is never a place to stop, so it leads to that child (down to a task group, whose tasks are the board). */
export function entryOf(n: ZNode): ZNode {
  const only = n.children.length === 1 ? n.children[0] : undefined;
  return only ? entryOf(only) : n;
}

/** The blocks of a node's canvas: its children, or the children of the one child it has when it has just one (a canvas never holds one block). */
export function blocksOf(n: ZNode): readonly ZNode[] {
  const only = n.children.length === 1 ? n.children[0] : undefined;
  return only && only.children.length > 0 ? blocksOf(only) : n.children;
}

export const atOf = (n: ZNode): MapAt => {
  const w = n.part;
  if (n.level === "plan" || !w) return { kind: "plan" };
  if (n.level === "part") return { kind: "part", part: w.id };
  if (n.level === "area") return { kind: "area", part: w.id, area: n.id.slice(w.id.length + 1) };
  return { kind: "group", part: w.id, epic: n.slice?.id ?? "" };
};

/** The node an address names, or null when the plan has none. A folded area still resolves, to its part. */
export function resolve(tree: Tree, at: MapAt): ZNode | null {
  if (at.kind === "plan") return tree.root;
  const part = tree.byId.get(at.part);
  if (!part || part.level !== "part") return null;
  if (at.kind === "part") return part;
  if (at.kind === "area") return tree.byId.get(`${at.part}/${at.area}`) ?? (part.foldedArea === at.area ? part : null);
  return part.children.flatMap((c) => (c.level === "area" ? c.children : [c])).find((g) => g.slice?.id === at.epic) ?? null;
}

// ---- what is waiting for what
/** An arrow between two blocks (or a block and a ghost): `waiting` tasks of `to` cannot start until tasks of `from` are done. */
export interface Edge {
  readonly id: string;
  readonly from: string;
  readonly to: string;
  /** Distinct tasks on the waiting side. */
  readonly waiting: number;
  /** Distinct tasks they wait for. */
  readonly blocking: number;
  /** Task-to-task links behind it. */
  readonly links: number;
  /** The waiting block comes before the one it waits for: a loop in the plan's order. */
  readonly loop: boolean;
}
/** A neighbour outside the canvas: the highest node on its side that the canvas does not sit in, placed before (it must finish first) or after (it waits for the canvas). */
export interface Ghost {
  readonly id: string;
  readonly node: ZNode;
  readonly side: "before" | "after";
}
export interface Canvas {
  /** The node whose card heads the canvas. */
  readonly node: ZNode;
  /** Every block of the canvas: the list shows them all. */
  readonly blocks: readonly ZNode[];
  /** The blocks a drawing has room for: the first `max`, in the order of the plan. */
  readonly drawn: readonly ZNode[];
  /** Every outside neighbour, strongest first; `shownGhosts` is what a drawing has room for. */
  readonly ghosts: readonly Ghost[];
  /** Every connection, strongest first. */
  readonly edges: readonly Edge[];
}

/** At most this many ghosts are drawn on each side of a canvas, and this many blocks; the list always has all of them. */
export const GHOSTS_PER_SIDE = 8;
const MAX_BLOCKS = 24;
const ghostId = (n: ZNode, side: "before" | "after"): string => `ghost:${side}:${n.id}`;

const strongest = (a: Edge, b: Edge): number => b.waiting - a.waiting || b.links - a.links || a.id.localeCompare(b.id);

/** One canvas: the blocks, every connection between them, and their outside neighbours. Each task link is counted once, at the canvas where both ends sit under one parent. */
export function canvasOf(tree: Tree, D: Pick<MapData, "needs" | "unlocks">, node: ZNode, max = MAX_BLOCKS): Canvas {
  const blocks = blocksOf(node);
  const blockOfTask = new Map<string, ZNode>();
  for (const b of blocks) for (const t of b.tasks) blockOfTask.set(t.id, b);
  // Everything above the blocks is shared with a neighbour outside; the first node of its chain that is not above is the ghost.
  const above = new Set(chainOf(tree, node));
  const first = blocks[0];
  if (first) for (const a of chainOf(tree, first)) above.add(a);
  const ghostOf = (taskId: string): ZNode | null => {
    const g = tree.groupOf.get(taskId);
    return g ? (chainOf(tree, g).find((a) => !above.has(a)) ?? null) : null;
  };
  const acc = new Map<string, { from: string; to: string; waiting: Set<string>; blocking: Set<string>; links: number }>();
  const ghosts = new Map<string, Ghost>();
  const link = (from: string, to: string, waitingTask: string, blockingTask: string): void => {
    const k = `${from}>${to}`;
    const a = acc.get(k) ?? { from, to, waiting: new Set<string>(), blocking: new Set<string>(), links: 0 };
    a.waiting.add(waitingTask);
    a.blocking.add(blockingTask);
    a.links++;
    acc.set(k, a);
  };
  const outside = (n: ZNode, side: "before" | "after"): string => {
    const id = ghostId(n, side);
    ghosts.set(id, { id, node: n, side });
    return id;
  };
  for (const [taskId, tb] of blockOfTask) {
    const t = tb.tasks.find((x) => x.id === taskId);
    if (!t) continue;
    for (const b of D.needs(t)) {
      const bb = blockOfTask.get(b.id);
      if (bb) {
        if (bb !== tb) link(bb.id, tb.id, t.id, b.id);
        continue;
      }
      const g = ghostOf(b.id);
      if (g) link(outside(g, "before"), tb.id, t.id, b.id);
    }
    for (const w of D.unlocks(t)) {
      if (blockOfTask.has(w.id)) continue;
      const g = ghostOf(w.id);
      if (g) link(tb.id, outside(g, "after"), w.id, t.id);
    }
  }
  const order = new Map(blocks.map((b, i) => [b.id, i]));
  const edges = [...acc.values()]
    .map((a): Edge => ({ id: `${a.from}>${a.to}`, from: a.from, to: a.to, waiting: a.waiting.size, blocking: a.blocking.size, links: a.links, loop: (order.get(a.from) ?? -1) > (order.get(a.to) ?? Infinity) }))
    .sort(strongest);
  const strength = (g: Ghost): number => sum(edges.filter((e) => e.from === g.id || e.to === g.id).map((e) => e.waiting));
  return { node, blocks, drawn: blocks.slice(0, max), edges, ghosts: [...ghosts.values()].sort((a, b) => strength(b) - strength(a) || a.id.localeCompare(b.id)) };
}

/** The ghosts a drawing has room for, and how many it left out. */
export function shownGhosts(c: Canvas): { readonly shown: readonly Ghost[]; readonly more: number } {
  const shown = (["before", "after"] as const).flatMap((side) => c.ghosts.filter((g) => g.side === side).slice(0, GHOSTS_PER_SIDE));
  return { shown, more: c.ghosts.length - shown.length };
}

/**
 * The arrows to draw: the strongest first, until there are at least max(6, 1.5 x blocks) and every block that has a connection has one.
 * `all` draws every connection. What is left out is always in the list.
 */
export function drawnEdges(c: Canvas, all: boolean): readonly Edge[] {
  if (all) return c.edges;
  const target = Math.max(6, Math.floor(c.blocks.length * 1.5));
  const drawn = c.edges.slice(0, target);
  const touched = new Set(drawn.flatMap((e) => [e.from, e.to]));
  const blockIds = new Set(c.blocks.map((b) => b.id));
  for (const e of c.edges.slice(target)) {
    if (![e.from, e.to].some((id) => blockIds.has(id) && !touched.has(id))) continue;
    drawn.push(e);
    touched.add(e.from);
    touched.add(e.to);
  }
  return drawn;
}

/** What a block waits for and what it unlocks: its connections, each with the node on the other end. */
export interface Neighbour extends Edge {
  readonly other: ZNode;
}
export function neighboursOf(c: Canvas, id: string): { readonly waits: readonly Neighbour[]; readonly unlocks: readonly Neighbour[] } {
  const nodeOf = new Map<string, ZNode>([...c.blocks.map((b): [string, ZNode] => [b.id, b]), ...c.ghosts.map((g): [string, ZNode] => [g.id, g.node])]);
  const pick = (me: "to" | "from"): Neighbour[] =>
    c.edges.flatMap((e) => {
      const other = nodeOf.get(me === "to" ? e.from : e.to);
      return e[me] === id && other ? [{ ...e, other }] : [];
    });
  return { waits: pick("to"), unlocks: pick("from") };
}
