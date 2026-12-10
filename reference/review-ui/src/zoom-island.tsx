// The one React island of the page: the canvas of the zoomable map. It draws what the page gives it (blocks, ghosts, arrows, their places)
// and says what the viewer did (selected, entered, went up). It keeps no plan data and no review state; the page owns both.
// The library's own classes (react-flow, react-flow__attribution) are themed in app.css.
// Zooming only scales and pans: a block is entered by its title, never by how far the canvas is zoomed.
import "@xyflow/react/dist/style.css";
import { BaseEdge, EdgeLabelRenderer, getSmoothStepPath, getViewportForBounds, Handle, MarkerType, Panel, Position, ReactFlow, ReactFlowProvider, useReactFlow, type Edge, type EdgeProps, type Node, type NodeProps, type Viewport } from "@xyflow/react";
import { memo, useCallback, useEffect, useMemo, useRef, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { BLOCK_W, GHOST_W, type Arc, type Box, type Pt } from "./zoom-layout";

// The layout library is only used when a canvas is drawn, so it comes with the island and not with the page.
export { arcsOf, placeCanvas, routeLabels } from "./zoom-layout";

export interface BlockProps {
  readonly id: string;
  readonly kind: "block" | "ghost";
  readonly box: Box;
  /** The inside of the block, built by the page from its own words (ring, state, title link, counts). */
  readonly html: string;
  /** The name a screen reader says, and the sentence that describes what it waits for and unlocks. */
  readonly label: string;
  readonly description: string;
  readonly hue: number | null;
  readonly dim: boolean;
}
export interface ArrowProps {
  readonly id: string;
  readonly from: string;
  readonly to: string;
  readonly text: string;
  readonly loop: boolean;
  /** Touches the selected block: drawn strong and labelled. */
  readonly lit: boolean;
  /** A block is selected and this arrow is not its own. */
  readonly faded: boolean;
  readonly labelled: boolean;
  /** 1 to 3: how many tasks wait, as a line weight. */
  readonly weight: 1 | 2 | 3;
  /** On a row of blocks the arrow is an arc: where it starts and ends along the row, how high it rises, and which side of the row it is on. */
  readonly arc: Arc | null;
  /** On a layered canvas an arrow runs through the free space the layout found for it, and its label sits on that route. */
  readonly route: readonly Pt[] | null;
  readonly labelAt: Pt | null;
  /** Where along its bend the vertical part of an elbow runs (0 to 1), so arrows between the same columns do not run over one another. */
  readonly bend: number;
}
export interface IslandProps {
  readonly blocks: readonly BlockProps[];
  /** Everything the canvas draws, arrows included: what the first view fits. */
  readonly bounds: Box;
  readonly arrows: readonly ArrowProps[];
  readonly selected: string | null;
  /** What the viewer did: a click on a block asks for its details, a click on its title enters it. */
  readonly onSelect: (id: string) => void;
  readonly onEnter: (id: string) => void;
  readonly reduced: boolean;
}
export interface Island {
  update(props: IslandProps): void;
  fit(): void;
  zoomBy(factor: number): void;
  /** Move keyboard focus to the block nearest in a direction from the one focused; false when there is none. */
  focusToward(dir: "left" | "right" | "up" | "down"): boolean;
  dispose(): void;
}

/** How far the canvas zooms, as a multiple of the scale that fits it: far enough in to read a block's smallest words, far enough out to see a big plan. */
const ZOOM_IN = 3.6;
const ZOOM_OUT = 0.2;
const PAD = 32;
/** Below this scale a block drops its line and chips and sets its name larger. */
const FAR = 0.62;

interface BlockData extends Record<string, unknown> {
  readonly p: BlockProps;
  readonly selected: boolean;
  readonly index: number;
  readonly onSelect: (id: string) => void;
  readonly onEnter: (id: string) => void;
}
type BlockNode = Node<BlockData, "block">;
interface ArrowData extends Record<string, unknown> {
  readonly a: ArrowProps;
}
type ArrowEdge = Edge<ArrowData, "arrow">;

const BlockView = memo(function BlockView({ data }: NodeProps<BlockNode>) {
  const { p, selected, index, onSelect, onEnter } = data;
  const ghost = p.kind === "ghost";
  return (
    <div
      className={`zb ${ghost ? "zb-ghost" : "zb-block"}${selected ? " is-selected" : ""}${p.dim ? " is-dim" : ""}`}
      data-zoom={p.id}
      data-w={p.hue ?? undefined}
      onClick={(e) => {
        // The title is a real link and the only way in: a plain click enters through the page (which keeps this block selected for Back), and a middle or modified click opens it in a tab. Anywhere else on a block selects it.
        const link = e.target instanceof Element ? e.target.closest("a") : null;
        if (!link) return ghost ? undefined : onSelect(p.id);
        if (e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) {
          e.preventDefault();
          onEnter(p.id);
        }
      }}
    >
      <Handle type="target" position={Position.Left} isConnectable={false} className="zb-handle" />
      <div className="zb-in" dangerouslySetInnerHTML={{ __html: p.html }} />
      <span className="visually-hidden" id={`zd-${index}`}>{p.description}</span>
      <Handle type="source" position={Position.Right} isConnectable={false} className="zb-handle" />
    </div>
  );
});

/** The x of the point `t` of the way along an arc whose two ends are `x1` and `x2` and whose handles are straight above them. */
const bezier = (x1: number, x2: number, t: number): number => x1 * (1 - t) ** 3 + 3 * x1 * (1 - t) ** 2 * t + 3 * x2 * (1 - t) * t ** 2 + x2 * t ** 3;

/** A route as a line that leaves and arrives level, through each of its points. */
const routePath = (pts: readonly Pt[]): string =>
  pts.map((p, i) => {
    const q = pts[i - 1];
    return q ? `C ${(q.x + p.x) / 2} ${q.y}, ${(q.x + p.x) / 2} ${p.y}, ${p.x} ${p.y}` : `M ${p.x} ${p.y}`;
  }).join(" ");
const midOf = (pts: readonly Pt[]): Pt => pts[Math.floor(pts.length / 2)] ?? { x: 0, y: 0 };

const ArrowView = memo(function ArrowView({ id, sourceX, sourceY, targetX, targetY, data, markerEnd }: EdgeProps<ArrowEdge>) {
  const a = data?.a;
  const arc = a?.arc ?? null;
  const dir = arc?.below ? 1 : -1;
  const route = a?.route ?? null;
  const [path, x, y] = route
    ? [routePath(route), a?.labelAt?.x ?? midOf(route).x, a?.labelAt?.y ?? midOf(route).y]
    : arc
    ? [`M ${arc.x1} ${arc.y} C ${arc.x1} ${arc.y + dir * arc.h}, ${arc.x2} ${arc.y + dir * arc.h}, ${arc.x2} ${arc.y}`, bezier(arc.x1, arc.x2, arc.lt), arc.y + dir * arc.h * (3 * (1 - arc.lt) ** 2 * arc.lt + 3 * (1 - arc.lt) * arc.lt ** 2)]
    : getSmoothStepPath({ sourceX, sourceY, targetX, targetY, sourcePosition: Position.Right, targetPosition: Position.Left, borderRadius: 16, stepPosition: a?.bend ?? 0.5 });
  return (
    <>
      <BaseEdge id={id} path={path} {...(markerEnd !== undefined ? { markerEnd } : {})} className={`za za-w${a?.weight ?? 1}${a?.loop ? " is-loop" : ""}${a?.lit ? " is-lit" : ""}${a?.faded ? " is-faded" : ""}`} />
      {a?.labelled && (
        <EdgeLabelRenderer>
          <span className={`zv-elabel${a.loop ? " is-loop" : ""}${a.faded ? " is-faded" : ""}`} style={{ transform: `translate(-50%, -50%) translate(${x}px, ${y}px) scale(var(--zv-ls, 1))` }}>
            {a.text}
          </span>
        </EdgeLabelRenderer>
      )}
    </>
  );
});

const nodeTypes = { block: BlockView };
const edgeTypes = { arrow: ArrowView };
const labels = { "node.a11yDescription.default": "", "node.a11yDescription.keyboardDisabled": "", "edge.a11yDescription.default": "" };

const fitOf = (b: Box, w: number, h: number): Viewport => {
  return getViewportForBounds({ x: b.x, y: b.y, width: b.w, height: b.h }, Math.max(1, w), Math.max(1, h), 0.05, 1.15, PAD);
};

type Dir = "left" | "right" | "up" | "down";
interface Controls {
  fit(): void;
  zoomBy(factor: number): void;
}

interface Size {
  readonly w: number;
  readonly h: number;
}
type Latest = { current: IslandProps };

/** The blocks and arrows as the canvas library wants them. Handlers are read from `latest`, so a new page of props never rebuilds a node for them. */
function useElements(props: IslandProps, latest: Latest): { nodes: BlockNode[]; edges: ArrowEdge[] } {
  const nodes = useMemo(
    () =>
      props.blocks.map((p, index): BlockNode => ({
        id: p.id,
        type: "block",
        position: { x: p.box.x, y: p.box.y },
        data: { p, index, selected: p.id === props.selected, onSelect: (id) => latest.current.onSelect(id), onEnter: (id) => latest.current.onEnter(id) },
        initialWidth: p.box.w,
        initialHeight: p.box.h,
        style: { width: p.box.w, height: p.box.h },
        className: p.kind === "ghost" ? "zn-ghost" : "zn-block",
        ariaLabel: p.label,
        domAttributes: { "aria-describedby": `zd-${index}` },
        draggable: false,
        selectable: false,
        connectable: false,
        focusable: true,
      })),
    [props.blocks, props.selected, latest],
  );
  const edges = useMemo(
    () =>
      props.arrows.map((a): ArrowEdge => ({
        id: a.id,
        source: a.from,
        target: a.to,
        type: "arrow",
        data: { a },
        focusable: false,
        selectable: false,
        markerEnd: { type: MarkerType.ArrowClosed, width: 14, height: 14, color: a.loop ? "var(--zv-loop)" : a.lit ? "var(--zv-lit)" : "var(--zv-edge)" },
      })),
    [props.arrows],
  );
  return { nodes, edges };
}

function Canvas({ props, controls, size }: { readonly props: IslandProps; readonly controls: { current: Controls | null }; readonly size: Size }) {
  const rf = useReactFlow();
  const latest = useRef(props);
  latest.current = props;
  const fit = useMemo(() => fitOf(props.bounds, size.w, size.h), [props.bounds, size.w, size.h]);
  const flow = useRef<HTMLDivElement>(null);
  // Far out, a block says only its name and its state, in larger type: the page sets the look from this attribute.
  const lod = useCallback((zoom: number): void => {
    flow.current?.setAttribute("data-far", zoom < FAR ? "1" : "0");
    // Labels on the arrows keep a readable size however far out the canvas is, up to twice their own.
    flow.current?.style.setProperty("--zv-ls", String(Math.min(2.2, Math.max(1, 1 / zoom))));
  }, []);
  useEffect(() => lod(fit.zoom), [lod, fit.zoom]);
  const fitRef = useRef(fit);
  fitRef.current = fit;
  useEffect(() => {
    controls.current = {
      fit: () => void rf.setViewport(fitRef.current, { duration: latest.current.reduced ? 0 : 200 }),
      zoomBy: (f) => void rf.zoomTo(rf.getZoom() * f, { duration: latest.current.reduced ? 0 : 120 }),
    };
    return () => {
      controls.current = null;
    };
  }, [rf, controls]);
  const { nodes, edges } = useElements(props, latest);
  const moved = useRef(false);
  const onMove = useCallback(
    (e: MouseEvent | TouchEvent | null, vp: Viewport) => {
      if (e) moved.current = true;
      lod(vp.zoom);
    },
    [lod],
  );
  // The size of the canvas changed: fit again, unless the viewer has taken the canvas somewhere.
  useEffect(() => {
    if (!moved.current) void rf.setViewport(fitRef.current);
  }, [rf, size.w, size.h]);
  const keys = (e: ReactKeyboardEvent<HTMLDivElement>): void => {
    if (e.target instanceof Element && e.target.closest("a, button") && e.key !== "+" && e.key !== "-" && e.key !== "0") return;
    if (e.key === "0") controls.current?.fit();
    else if (e.key === "+" || e.key === "=") controls.current?.zoomBy(1.25);
    else if (e.key === "-") controls.current?.zoomBy(0.8);
  };
  return (
    <div className="zv-flow" ref={flow} onKeyDown={keys}>
      <ReactFlow
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        defaultViewport={fit}
        minZoom={fit.zoom * ZOOM_OUT}
        maxZoom={fit.zoom * ZOOM_IN}
        onMove={onMove}
        nodesDraggable={false}
        nodesConnectable={false}
        elementsSelectable={false}
        edgesFocusable={false}
        edgesReconnectable={false}
        deleteKeyCode={null}
        selectionKeyCode={null}
        multiSelectionKeyCode={null}
        zoomOnDoubleClick={false}
        // A node only takes the pointer when it has a click handler; the block's own handlers do the work.
        onNodeClick={() => undefined}
        ariaLabelConfig={labels}
        disableKeyboardA11y
        proOptions={{ hideAttribution: false }}
      >
        <Panel position="bottom-left" className="zv-ctl">
          <button type="button" className="zv-btn" aria-label="Zoom in" onClick={() => controls.current?.zoomBy(1.25)}>+</button>
          <button type="button" className="zv-btn" aria-label="Zoom out" onClick={() => controls.current?.zoomBy(0.8)}>−</button>
          <button type="button" className="zv-btn zv-fit" aria-label="Fit the whole canvas" onClick={() => controls.current?.fit()}>Fit</button>
        </Panel>
      </ReactFlow>
    </div>
  );
}

/**
 * How big each block must be to say all it says: its text drawn at its width, near and far (far out the words are larger), and widened where one
 * word is longer than the block. Measured in a hidden copy of the page's own markup, so the layout leaves room for what is drawn, never less.
 */
export function measureBlocks(host: HTMLElement, items: readonly { readonly id: string; readonly kind: "block" | "ghost"; readonly html: string }[]): Map<string, Size> {
  const out = new Map<string, Size>();
  const box = document.createElement("div");
  box.className = "zv-measure";
  box.setAttribute("aria-hidden", "true");
  host.appendChild(box);
  try {
    for (const far of ["0", "1"]) {
      const wrap = document.createElement("div");
      wrap.className = "zv-flow";
      wrap.dataset["far"] = far;
      for (const it of items) {
        const w = it.kind === "ghost" ? GHOST_W : BLOCK_W;
        const node = document.createElement("div");
        node.className = `zb ${it.kind === "ghost" ? "zb-ghost" : "zb-block"}`;
        node.style.width = `${w}px`;
        node.dataset["id"] = it.id;
        node.innerHTML = `<div class="zb-in">${it.html}</div>`;
        wrap.appendChild(node);
      }
      box.appendChild(wrap);
      for (const node of wrap.querySelectorAll<HTMLElement>(".zb")) {
        const id = node.dataset["id"] ?? "";
        const w = widthOf(node);
        const prev = out.get(id);
        out.set(id, { w: Math.max(prev?.w ?? 0, w), h: Math.max(prev?.h ?? 0, Math.ceil(node.getBoundingClientRect().height)) });
      }
      wrap.remove();
    }
  } finally {
    box.remove();
  }
  return out;
}
/** The width a block needs: its own, and more by as much as any line inside it runs past its box (a word that does not fit is never cut). */
const widthOf = (node: HTMLElement): number => {
  let over = Math.max(0, node.scrollWidth - node.clientWidth);
  for (const el of node.querySelectorAll<HTMLElement>("*")) over = Math.max(over, el.scrollWidth - el.clientWidth);
  return node.clientWidth + over + 2;
};

const centre = (el: Element): { x: number; y: number } => {
  const r = el.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
};

/** Mount the canvas into `el`, which must already have its size. Drawing is synchronous, so the blocks are in the page when this returns. */
export function mountIsland(el: HTMLElement, first: IslandProps): Island {
  const root = createRoot(el);
  const controls: { current: Controls | null } = { current: null };
  let size: Size = { w: el.clientWidth, h: el.clientHeight };
  let last = first;
  const draw = (p: IslandProps): void => {
    last = p;
    flushSync(() => root.render(<ReactFlowProvider><Canvas props={p} controls={controls} size={size} /></ReactFlowProvider>));
  };
  draw(first);
  // A window that changes size changes what fits: the canvas is fitted again unless the viewer has moved it.
  const watch = new ResizeObserver(() => {
    if (el.clientWidth === size.w && el.clientHeight === size.h) return;
    size = { w: el.clientWidth, h: el.clientHeight };
    draw(last);
  });
  watch.observe(el);
  return {
    update: draw,
    fit: () => controls.current?.fit(),
    zoomBy: (f) => controls.current?.zoomBy(f),
    focusToward: (dir: Dir) => {
      const here = document.activeElement?.closest(".zn-block, .zn-ghost");
      if (!here || !el.contains(here)) return false;
      const from = centre(here);
      const ahead = (d: { x: number; y: number }): boolean => (dir === "right" ? d.x > 8 : dir === "left" ? d.x < -8 : dir === "down" ? d.y > 8 : d.y < -8);
      const best = [...el.querySelectorAll<HTMLElement>(".zn-block, .zn-ghost")]
        .filter((n) => n !== here)
        .map((n) => ({ n, d: { x: centre(n).x - from.x, y: centre(n).y - from.y } }))
        .filter(({ d }) => ahead(d))
        // The nearest in the direction, with the cross-axis counting double so the next block in the row wins over one far above it.
        .sort((a, b) => (dir === "left" || dir === "right" ? Math.abs(a.d.x) + 2 * Math.abs(a.d.y) - (Math.abs(b.d.x) + 2 * Math.abs(b.d.y)) : Math.abs(a.d.y) + 2 * Math.abs(a.d.x) - (Math.abs(b.d.y) + 2 * Math.abs(b.d.x))))[0];
      best?.n.focus();
      return best !== undefined;
    },
    dispose: () => {
      watch.disconnect();
      root.unmount();
    },
  };
}
