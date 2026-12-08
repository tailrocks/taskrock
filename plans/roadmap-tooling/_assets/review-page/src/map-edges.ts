import type { Raw } from "./html";

// Lines between the boxes of the map. One rule keeps them readable: a line is drawn only where it can run through
// empty space, in short elbows. A line that would cross any other box is not drawn at all. The words "Needs" and
// "Unlocks" on every box carry that link instead, so nothing is lost and no line ever crosses text.

export type EdgeKind = "seq" | "route" | "need" | "unlock" | "dep";
export interface Edge {
  readonly from: string;
  readonly to: string;
  readonly kind: EdgeKind;
}
/** How an elbow runs: sideways between columns, or downwards between rows of steps. `flow` draws straight and short links. */
export type Layout = "flow" | "cols" | "rows";

export interface Graph {
  /** Always drawn: the order of the waves, the longest chain of a wave, or every link inside an epic. */
  readonly base: readonly Edge[];
  /** from -> to -> number of task links; `to` waits for `from`. */
  readonly links: ReadonlyMap<string, ReadonlyMap<string, number>>;
  readonly layout: Layout;
  readonly selected: string | null;
  readonly note: (focus: string | null, needs: readonly string[], unlocks: readonly string[]) => Raw;
}

interface Box {
  readonly l: number;
  readonly t: number;
  readonly r: number;
  readonly b: number;
  readonly cx: number;
  readonly cy: number;
}
const KINDS: readonly EdgeKind[] = ["seq", "route", "need", "unlock", "dep"];
const DEFS = `<defs>${KINDS.map((k) => `<marker id="mpa-${k}" class="mk-${k}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" markerUnits="userSpaceOnUse" orient="auto"><path d="M0 1 10 5 0 9z"/></marker>`).join("")}</defs>`;

let observer: ResizeObserver | null = null;

export function wireCanvas(root: HTMLElement, g: Graph): void {
  observer?.disconnect();
  const canvas = root.querySelector<HTMLElement>(".mp-canvas");
  const svg = canvas?.querySelector<SVGSVGElement>("svg.mp-edges");
  const note = root.querySelector<HTMLElement>(".mp-note");
  if (!canvas || !svg) return;
  const nodes = new Map<string, HTMLElement>();
  for (const el of canvas.querySelectorAll<HTMLElement>("[data-node]")) nodes.set(el.dataset["node"] ?? "", el);
  const incoming = new Map<string, Map<string, number>>();
  for (const [from, row] of g.links) {
    for (const [to, n] of row) {
      const back = incoming.get(to) ?? new Map<string, number>();
      back.set(from, n);
      incoming.set(to, back);
    }
  }
  let hover: string | null = null;

  const draw = (): void => {
    const f = hover ?? g.selected;
    const edges: Edge[] = [...g.base];
    const needs = [...(f ? (incoming.get(f)?.keys() ?? []) : [])];
    const unlocks = [...(f ? (g.links.get(f)?.keys() ?? []) : [])];
    // Straight links across a row of cards would cross other cards, so only the elbow layouts draw them.
    if (g.layout !== "flow") {
      for (const from of needs) edges.push({ from, to: f ?? "", kind: "need" });
      for (const to of unlocks) edges.push({ from: f ?? "", to, kind: "unlock" });
    }
    const lit = new Set([...needs, ...unlocks]);
    canvas.toggleAttribute("data-focus", f !== null);
    const fw = f ? nodes.get(f)?.dataset["w"] : undefined;
    if (fw) canvas.style.setProperty("--hue", `var(--w${fw})`);
    else canvas.style.removeProperty("--hue");
    for (const [id, el] of nodes) {
      el.classList.toggle("is-focus", id === f);
      el.classList.toggle("is-lit", lit.has(id));
    }
    paint(canvas, svg, nodes, edges, g.layout);
    if (note) note.innerHTML = g.note(f, needs, unlocks).value;
  };
  const nodeAt = (t: EventTarget | null): string | null => (t instanceof Element ? (t.closest<HTMLElement>("[data-node]")?.dataset["node"] ?? null) : null);
  canvas.addEventListener("pointerover", (e) => {
    // Touch has no hover: a tap navigates, and the words on each box already say what it needs.
    if (e.pointerType === "touch") return;
    const n = nodeAt(e.target);
    if (n !== hover) {
      hover = n;
      draw();
    }
  });
  canvas.addEventListener("pointerleave", () => {
    hover = null;
    draw();
  });
  canvas.addEventListener("focusin", (e) => {
    hover = nodeAt(e.target);
    draw();
  });
  canvas.addEventListener("focusout", (e) => {
    if (e.relatedTarget instanceof Node && canvas.contains(e.relatedTarget)) return;
    hover = null;
    draw();
  });
  observer = new ResizeObserver(() => draw());
  observer.observe(canvas);
  void document.fonts.ready.then(draw);
  draw();
}

/** A straight or gently curved link between neighbours, for the order of the waves. */
function flow(a: Box, b: Box): string {
  const dx = b.cx - a.cx;
  const dy = b.cy - a.cy;
  if (Math.abs(dx) >= Math.abs(dy)) {
    const s = dx >= 0 ? 1 : -1;
    const x1 = s > 0 ? a.r : a.l;
    const x2 = s > 0 ? b.l : b.r;
    return `M${x1} ${a.cy} L${x2} ${b.cy}`;
  }
  const s = dy >= 0 ? 1 : -1;
  const y1 = s > 0 ? a.b : a.t;
  const y2 = s > 0 ? b.t : b.b;
  return `M${a.cx} ${y1} L${b.cx} ${y2}`;
}

type Seg = readonly [x1: number, y1: number, x2: number, y2: number];
const hits = (s: Seg, r: Box, pad: number): boolean => {
  const l = Math.min(s[0], s[2]) - 1;
  const rr = Math.max(s[0], s[2]) + 1;
  const t = Math.min(s[1], s[3]) - 1;
  const bb = Math.max(s[1], s[3]) + 1;
  return rr > r.l - pad && l < r.r + pad && bb > r.t - pad && t < r.b + pad;
};

/** The elbow from a to b as segments, or null when b does not lie beyond a in the layout's direction. */
function elbow(a: Box, b: Box, layout: "cols" | "rows"): { d: string; segs: readonly Seg[] } | null {
  if (layout === "cols") {
    if (b.l < a.r + 12) return null;
    const mx = b.l - 12;
    return { d: `M${a.r} ${a.cy} H${mx} V${b.cy} H${b.l}`, segs: [[a.r, a.cy, mx, a.cy], [mx, a.cy, mx, b.cy], [mx, b.cy, b.l, b.cy]] };
  }
  if (b.t < a.b + 12) return null;
  const my = b.t - 10;
  return { d: `M${a.cx} ${a.b} V${my} H${b.cx} V${b.t}`, segs: [[a.cx, a.b, a.cx, my], [a.cx, my, b.cx, my], [b.cx, my, b.cx, b.t]] };
}

function paint(canvas: HTMLElement, svg: SVGSVGElement, nodes: ReadonlyMap<string, HTMLElement>, edges: readonly Edge[], layout: Layout): void {
  // Measure the page without the previous drawing: an old, wider drawing would otherwise keep the canvas wide.
  svg.setAttribute("width", "0");
  svg.setAttribute("height", "0");
  const base = canvas.getBoundingClientRect();
  const w = canvas.scrollWidth;
  const h = canvas.scrollHeight;
  svg.setAttribute("viewBox", `0 0 ${w} ${h}`);
  svg.setAttribute("width", String(w));
  svg.setAttribute("height", String(h));
  const boxes = new Map<string, Box>();
  for (const [id, el] of nodes) {
    const r = el.getBoundingClientRect();
    if (r.width === 0) continue;
    const l = r.left - base.left;
    const t = r.top - base.top;
    boxes.set(id, { l, t, r: l + r.width, b: t + r.height, cx: l + r.width / 2, cy: t + r.height / 2 });
  }
  // One line per pair of boxes; a later edge (focus) replaces an earlier one (the quiet base line).
  const drawn = new Map<string, string>();
  for (const e of edges) {
    const a = boxes.get(e.from);
    const b = boxes.get(e.to);
    if (!a || !b) continue;
    const key = `${e.from}>${e.to}`;
    let d: string;
    if (e.kind === "seq" || layout === "flow") d = flow(a, b);
    else {
      const route = elbow(a, b, layout);
      if (!route) continue;
      let clear = true;
      for (const [id, box] of boxes) {
        if (id === e.from || id === e.to) continue;
        if (route.segs.some((s) => hits(s, box, 3))) {
          clear = false;
          break;
        }
      }
      if (!clear) continue;
      d = route.d;
    }
    drawn.set(key, `<path class="e-${e.kind}" d="${d}" marker-end="url(#mpa-${e.kind})"/>`);
  }
  svg.innerHTML = DEFS + [...drawn.values()].join("");
}
