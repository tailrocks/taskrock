// The zoomable map as pages: the whole plan (#/), a part, an area, and below them the board of one task group.
// Each canvas is one level: its blocks and what waits for what, drawn by the island, with the same blocks as a list, a side panel
// and a bar of crumbs. Entering a block, by its title, is a new address; so is going up. Zooming only scales and pans.
import { boardDialog, boardView, type BoardLinks } from "./board";
import type { Ctx, View } from "./ctx";
import { html, join, plural, raw, type Raw } from "./html";
import { icon } from "./icons";
import { taskHref } from "./labels";
import { mapData, type MapData } from "./mapdata";
import { shortcutsOn } from "./mode";
import { hrefs, type MapAt, type Route } from "./router";
import { gatePill, partOf, storyOf } from "./story";
import { ring, titleHtml } from "./ui";
import { dialogMarkup, syncDialog, type DialogContent, type DialogHost } from "./zoom-dialog";
import { issuesText } from "./names";
import { blockHtml, chipsOf, countsText, describe, edgeText, ghostHtml, levelWord, listHtml, nameOf, stateFor, stateHtml } from "./zoom-blocks";
import type { ArrowProps, BlockProps, Island, IslandProps } from "./zoom-island";
import type { Placed } from "./zoom-layout";
import { barHtml, crumbsOf, enterHref, upHref, type Keep } from "./zoom-nav";
import { panelHtml } from "./zoom-panel";
import { atOf, blocksOf, buildTree, canvasOf, chainOf, drawnEdges, entryOf, resolve, shownGhosts, type Canvas, type Tree, type ZNode } from "./zoom-tree";

// ---- the island: React and the canvas library are a chunk of their own, loaded after the page has its first content
type IslandModule = typeof import("./zoom-island");
/** The longest the canvas waits for a frame to be painted before it loads anyway. */
const PAINT_WAIT_MS = 400;
let loaded: IslandModule | null = null;
let loading: Promise<IslandModule> | null = null;
/** The first canvas waits for the chunk; every later one finds it here and draws in the same breath as the page. */
const loadIsland = (): Promise<IslandModule> => (loading ??= import("./zoom-island").then((m) => (loaded = m)));
/**
 * Run `fn` once the page has been painted: the chunk is large, and its download and its run must not come before the words on the page.
 * A page that never gets a frame (a hidden tab, a headless capture) would wait forever for one, so a timer is the other way to get here.
 */
const afterPaint = (fn: () => void): void => {
  let done = false;
  const run = (): void => {
    if (done) return;
    done = true;
    fn();
  };
  requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(run, 0)));
  setTimeout(run, PAINT_WAIT_MS);
};

// ---- the tree of a plan
const trees = new WeakMap<object, Tree>();
/** The plan's tree, built once. The words come from its story: the written ones, else what the plan file says. */
function treeOf(ctx: Ctx): Tree {
  const hit = trees.get(ctx.proposal);
  if (hit) return hit;
  const D = mapData(ctx);
  const story = storyOf(ctx);
  const areaTexts = new Map([...ctx.proposal.intro.products, ...ctx.proposal.intro.foundation].map((p) => [p.name.toLowerCase(), p.text]));
  const made = buildTree(D, {
    proposal: story.proposal,
    areas: story.areas,
    partName: (w) => partOf(story, w).name,
    // A part with no line of its own says what it holds, from its first task groups.
    partLine: (w) => story.parts[w.id]?.line || w.text.goal || (w.slices.length === 0 ? "" : `${plural(w.slices.length, "task group")}: ${w.slices.slice(0, 2).map((s) => s.label).join(", ")}`),
    areaTexts,
  });
  trees.set(ctx.proposal, made);
  return made;
}

// ---- the address
interface Opts {
  readonly sel: string | null;
  /** The stage (release) of the part on screen. */
  readonly r: string | null;
  readonly mine: boolean;
  /** Draw every connection. */
  readonly links: boolean;
  readonly view: "map" | "list" | null;
  readonly at: string | null;
  /** The step of the tour that is open. */
  readonly tour: string | null;
  /** What the dialog shows: a block's details, or a task group's board. */
  readonly open: string | null;
  /** The task whose card is open on a board. */
  readonly t: string | null;
}
const optsOf = (p: URLSearchParams): Opts => ({ sel: p.get("sel"), r: p.get("r"), mine: p.get("mine") === "1", links: p.get("links") === "all", view: p.get("view") === "list" ? "list" : p.get("view") === "map" ? "map" : null, at: p.get("at"), tour: p.get("tour"), open: p.get("open"), t: p.get("t") });
const paramsOf = (o: Opts): Record<string, string | null> => ({ sel: o.sel, r: o.r, mine: o.mine ? "1" : null, links: o.links ? "all" : null, view: o.view, at: o.at, tour: o.tour, open: o.open, t: o.t });
/** What stays in the address when you move between levels. */
const keepOf = (o: Opts): Keep => ({ mine: o.mine ? "1" : null, view: o.view });
const sameAt = (a: MapAt, b: MapAt): boolean => JSON.stringify(a) === JSON.stringify(b);
/** Narrow screens open the list: a canvas of blocks is a poor fit for a phone. */
const listFirst = (o: Opts): boolean => o.view === "list" || (o.view === null && matchMedia("(max-width: 699px)").matches);

/** The address to go to instead of this one, or null: an old address or a folded level. */
export function mapRedirect(ctx: Ctx, route: Route): string | null {
  if (route.kind === "redirect") return route.to;
  if (route.kind !== "map") return null;
  const node = resolve(treeOf(ctx), route.at);
  const to = node ? entryOf(node) : null;
  const params = Object.fromEntries([...route.params]);
  if (node && to && to !== node && route.at.kind !== "plan") return hrefs.map(atOf(to), params);
  if (node && node.level === "part" && route.at.kind === "area") return hrefs.map(atOf(node), params);
  return null;
}

function lost(at: MapAt, D: Pick<MapData, "words">): View {
  const [what, up, to] = at.kind === "area" ? [`This area is not in this ${D.words.noun}.`, `Go to the ${D.words.noun}`, hrefs.map({ kind: "part", part: at.part })] : at.kind === "group" ? [`This task group is not in this ${D.words.noun}.`, `Go to the ${D.words.noun}`, hrefs.map({ kind: "part", part: at.part })] : [`This ${D.words.noun} is not in this plan.`, "Go to the whole plan", hrefs.map({ kind: "plan" })];
  return { title: "Not on the map", body: html`<div class="container page-body"><div class="blankslate big">${icon("map", 40)}<h1>Not on the map</h1><p>${what}</p><p><a class="btn btn-primary" href="${to}">${up}</a></p></div></div>` };
}

export function mapView(ctx: Ctx, at: MapAt, params: URLSearchParams): View {
  const tree = treeOf(ctx);
  const node = resolve(tree, at);
  if (!node) return lost(at, mapData(ctx));
  return node.level === "group" ? boardView(ctx, tree, node, params) : canvasView(ctx, tree, node, at, optsOf(params));
}

// ---- one canvas
const canvases = new WeakMap<ZNode, Canvas>();
/** The canvas of a node, built once. Where its blocks sit is worked out when the drawing is: the layout library comes with the island. */
function canvasFor(tree: Tree, D: MapData, node: ZNode): Canvas {
  const hit = canvases.get(node);
  if (hit) return hit;
  const made = canvasOf(tree, D, node);
  canvases.set(node, made);
  return made;
}

/** The release on screen, when the part has stages and one is chosen. */
const stageOf = (node: ZNode, o: Opts): { readonly label: string; readonly name: string; readonly ids: ReadonlySet<string> } | null => {
  const r = node.part?.releases.find((x) => x.label === o.r);
  return r ? { label: r.label, name: r.name, ids: r.taskIds } : null;
};

/** The strip above the canvas: where you are (a ring, the name, the counts), the stage buttons of a part that ships in stages, how many connections are drawn, Map or List, and the way to the details. */
function stripHtml(ctx: Ctx, node: ZNode, canvas: Canvas, tree: Tree, o: Opts, at: MapAt, asList: boolean): Raw {
  const D = mapData(ctx);
  const w = node.part;
  const st = stateFor(ctx, node);
  const siblings = tree.parentOf(node)?.children ?? [];
  const where = node.level === "part" ? `${levelWord(D, node)} ${siblings.indexOf(node) + 1} of ${siblings.length}` : levelWord(D, node);
  const href = (over: Partial<Record<keyof Opts, string | null>>): string => hrefs.map(at, { ...paramsOf(o), ...over });
  const chips = chipsOf(ctx, node, null);
  const stages = node.level === "part" && w && w.releases.length > 0
    ? html`<nav class="zv-stages" aria-label="Stages"><span class="muted">Stage</span>${join(w.releases.map((r) => html`<a class="btn sm" data-replace href="${href({ r: o.r === r.label ? null : r.label })}" ${o.r === r.label ? raw('aria-current="true"') : ""} title="${r.goal}">${r.name}<span class="muted"> · ${plural(r.taskIds.size, "task")}</span></a>`))}</nav>`
    : html``;
  const total = canvas.edges.length;
  const drawn = drawnEdges(canvas, false).length;
  const cap = !asList && canvas.blocks.length > canvas.drawn.length ? ` Showing the first ${canvas.drawn.length} of ${canvas.blocks.length}: the List has them all.` : "";
  const note = !asList && total > drawn && !o.links
    ? html`Showing the ${drawn} strongest of ${total} connections. <a data-replace href="${href({ links: "all" })}">Show all</a>.${cap}`
    : !asList && o.links && total > 6
      ? html`Showing all ${total} connections. <a data-replace href="${href({ links: null })}">Show fewer</a>.${cap}`
      : html`${cap.trim()}`;
  return html`<div class="zv-strip"><header class="zv-head" data-zoom-head><span class="zv-ring" data-zstate="${node.id}" aria-hidden="true">${ring(st.counts, 40, "", html`<span class="mp-ic">${icon(node.part?.text.icon ?? "flag", 16)}</span>`)}</span>
      <div class="zv-head-text"><p class="zv-kicker">${where}</p><h1>${node.title}</h1></div>
      <p class="mp-meta">${countsText(D, node)}${node.level === "plan" ? `, ${issuesText(ctx.model)} in all` : ""}${chips.length > 0 ? html` · ${join(chips.map((c) => html`<span class="zb-chip">${icon(c.icon, 12)}${c.text}</span>`), " ")}` : ""}</p></header>
    ${stages}<span class="zv-sp"></span><p class="zv-note" id="zv-note">${note}</p>
    <div class="seg-btns" role="group" aria-label="Show as"><a class="btn-seg" data-replace href="${href({ view: "map" })}" ${asList ? "" : raw('aria-current="true"')}>Map</a><a class="btn-seg" data-replace href="${href({ view: "list" })}" ${asList ? raw('aria-current="true"') : ""}>List</a></div>
    <a class="btn sm zv-details" href="${href({ sel: node.id, open: null, t: null })}" data-details="${node.id}">${icon("question", 14)}Details</a>
    ${node.line ? html`<p class="zv-goal">${titleHtml(node.line)}</p>` : ""}</div>`;
}

/** The Open button, the Details button and the titles in the list are links; a plain click goes through the page, which keeps the block lit for Back and opens a dialog without leaving. */
function wireEntering(root: HTMLElement, act: { readonly enter: (id: string) => void; readonly select: (id: string) => void }): void {
  root.addEventListener("click", (e) => {
    if (!(e instanceof MouseEvent) || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const link = e.target instanceof Element ? e.target.closest<HTMLElement>("a[data-open], a[data-details], .zl-item a.zb-link") : null;
    if (!link || link.closest(".react-flow")) return;
    const details = link.dataset["details"];
    const id = details ?? link.dataset["open"] ?? link.closest<HTMLElement>(".zl-item")?.dataset["zoom"];
    if (!id) return;
    e.preventDefault();
    if (details) act.select(id);
    else act.enter(id);
  });
}
/** Back lands on a canvas with the block just left selected: it gets the focus too, unless the viewer is already somewhere. */
function focusSelected(root: HTMLElement, sel: string | null): void {
  const a = document.activeElement;
  if (sel && (a === document.body || a === root)) root.querySelector<HTMLElement>(`.zn-block[data-id="${CSS.escape(sel)}"], .zl-item[data-zoom="${CSS.escape(sel)}"] a`)?.focus({ preventScroll: true });
}

interface Scene {
  readonly ctx: Ctx;
  readonly node: ZNode;
  readonly canvas: Canvas;
  readonly placed: Placed | null;
  /** Places the arrows and their labels (it lives in the island's chunk, so it is there once the canvas is). */
  readonly lay: Pick<IslandModule, "arcsOf" | "routeLabels"> | null;
}
interface Handlers {
  readonly open: (id: string) => void;
  readonly enter: (id: string) => void;
}
const NO_BOX = { x: 0, y: 0, w: 0, h: 0 } as const;

/** Tasks of a block that are in the stage on screen; null when no stage is chosen. */
function stageCount(node: ZNode, n: ZNode, o: Opts): number | null {
  const s = stageOf(node, o);
  return s ? n.tasks.filter((t) => s.ids.has(t.id)).length : null;
}
/** A block is dimmed when a lens is on and it has nothing in it: no task of the owner's, or none in the stage. */
const dimmed = (node: ZNode, n: ZNode, o: Opts): boolean => (o.mine && n.yours === 0) || stageCount(node, n, o) === 0;

/** Everything the island draws for one canvas and one address: the blocks and ghosts in reading order, and the arrows with what is lit. */
function islandProps(s: Scene, o: Opts, h: Handlers): IslandProps {
  const { ctx, node, canvas, placed } = s;
  const D = mapData(ctx);
  // The block that is lit: the one whose details are open, else the one just left (Back puts you on it).
  const sel = canvas.blocks.find((b) => b.id === o.sel) ?? null;
  const keep = keepOf(o);
  const blocks: BlockProps[] = canvas.drawn.map((n) => ({ id: n.id, kind: "block", box: placed?.boxes.get(n.id) ?? NO_BOX, html: blockHtml(ctx, n, { keep, stage: stageCount(node, n, o) }).value, label: nameOf(ctx, canvas, n), description: describe(canvas, n.id), hue: n.hue, dim: dimmed(node, n, o) }));
  const ghosts: BlockProps[] = shownGhosts(canvas).shown.map((g) => ({ id: g.id, kind: "ghost", box: placed?.boxes.get(g.id) ?? NO_BOX, html: ghostHtml(D, g, canvas, keep).value, label: `${g.node.title}, outside this ${levelWord(D, node)}, ${g.side === "before" ? "comes first" : "waits for this"}`, description: "Its title opens it.", hue: g.node.hue, dim: false }));
  const placedIds = new Set([...blocks, ...ghosts].map((b) => b.id));
  const own = sel ? canvas.edges.filter((e) => e.from === sel.id || e.to === sel.id) : [];
  const edges = [...new Map([...drawnEdges(canvas, o.links), ...own].map((e) => [e.id, e])).values()].filter((e) => placedIds.has(e.from) && placedIds.has(e.to));
  const top = new Set(canvas.edges.slice(0, 6).map((e) => e.id));
  const level = canvas.blocks[0]?.level ?? "group";
  const litOf = (e: { from: string; to: string }): boolean => sel !== null && (e.from === sel.id || e.to === sel.id);
  const labelled = (e: { id: string; from: string; to: string; loop: boolean }): boolean => (sel ? litOf(e) : placed?.row ? top.has(e.id) : !e.loop);
  // An outside neighbour says what it waits for in its own words; its arrows are drawn when its block is selected, or when every connection is asked for.
  const ghostIds = new Set(ghosts.map((g) => g.id));
  const shown = edges.filter((e) => o.links || litOf(e) || !(ghostIds.has(e.from) || ghostIds.has(e.to)));
  const wording = shown.map((e) => ({ id: e.id, from: e.from, to: e.to, loop: e.loop, label: labelled(e) ? edgeText(e, D, level) : null }));
  const arcs = placed?.row && s.lay ? s.lay.arcsOf(wording, placed) : null;
  const labelAt = placed && !placed.row && s.lay ? s.lay.routeLabels(wording, placed) : null;
  const arrows: ArrowProps[] = shown.map((e, idx) => {
    const lit = litOf(e);
    return { id: e.id, from: e.from, to: e.to, text: edgeText(e, D, level), loop: e.loop, lit, faded: sel !== null && !lit, labelled: labelled(e), weight: e.waiting >= 30 ? 3 : e.waiting >= 8 ? 2 : 1, bend: 0.3 + 0.4 * (((idx * 7) % 5) / 4), arc: arcs?.get(e.id) ?? null, route: placed?.routes.get(e.id) ?? null, labelAt: labelAt?.get(e.id) ?? null };
  });
  // The page order of the blocks is the reading order: left to right by step, then top to bottom.
  const rank = new Map((placed?.reading ?? []).map((id, i) => [id, i]));
  return { bounds: placed?.bounds ?? NO_BOX, blocks: [...blocks, ...ghosts].sort((a, b) => (rank.get(a.id) ?? 0) - (rank.get(b.id) ?? 0)), arrows, selected: sel?.id ?? null, reduced: matchMedia("(prefers-reduced-motion: reduce)").matches, onSelect: h.open, onEnter: h.enter };
}

/** What a canvas page holds while it is on screen: where it is, how the address reads, and what is drawn. */
interface Ctl {
  readonly ctx: Ctx;
  readonly tree: Tree;
  readonly node: ZNode;
  readonly canvas: Canvas;
  readonly at: MapAt;
  cur: Opts;
  island: Island | null;
  placed: Placed | null;
  lay: Scene["lay"];
  /** The dialog was opened from this canvas by a step in the history, so closing it is a step back. */
  pushed: boolean;
}
const hereOf = (c: Ctl, o: Opts): string => hrefs.map(atOf(c.node), paramsOf(o));
const listOf = (c: Ctl, o: Opts): Raw => listHtml(c.ctx, c.canvas, { keep: keepOf(o), stage: null, selected: o.sel, dim: (n) => dimmed(c.node, n, o) });
const propsOf = (c: Ctl, o: Opts): IslandProps => islandProps({ ctx: c.ctx, node: c.node, canvas: c.canvas, placed: c.placed, lay: c.lay }, o, { open: (id) => select(c, id), enter: (id) => enterBlock(c, id) });

/** Select a block (or, with the canvas's own id, the canvas itself): it is lit and its details open in the panel beside the canvas. A change of the address, not a step in the history. */
function select(c: Ctl, id: string): void {
  location.replace(hereOf(c, { ...c.cur, sel: id, open: null, t: null }));
}
/** The board of a task group, in the dialog: a step in the history, so Back closes it. */
function openDetails(c: Ctl, id: string, t: string | null = null): void {
  const shown = c.cur.open !== null;
  c.pushed = c.pushed || !shown;
  const to = hereOf(c, { ...c.cur, open: id, t });
  if (shown) location.replace(to);
  else location.hash = to;
}
function closeDialog(c: Ctl): void {
  const shut = hereOf(c, { ...c.cur, open: null, t: null });
  if (c.pushed) {
    c.pushed = false;
    history.back();
  } else location.replace(shut);
}
function enterBlock(c: Ctl, id: string): void {
  const ghost = c.canvas.ghosts.find((g) => g.id === id);
  const n = ghost?.node ?? c.canvas.blocks.find((b) => b.id === id);
  if (!n) return;
  const to = entryOf(n);
  // A task group opens as its board in the dialog; the one task of a group with one task opens its card.
  if (!ghost && to.level === "group") return openDetails(c, to.id, to.tasks.length === 1 ? (to.tasks[0]?.id ?? null) : null);
  if (c.cur.open !== null || ghost) return void location.replace(enterHref(n, keepOf(c.cur)));
  // The block stays lit in this address, so Back lands here with it marked and focused.
  history.replaceState(history.state, "", `${location.pathname}${location.search}${hereOf(c, { ...c.cur, sel: id })}`);
  location.hash = enterHref(n, keepOf(c.cur));
}
function goUp(c: Ctl): void {
  const to = upHref(c.tree, c.node, keepOf(c.cur));
  if (to) location.hash = to;
}

/** What the dialog shows for this address: a task group's board; nothing when `open` names no task group on this canvas. */
function dialogOf(c: Ctl): DialogContent | null {
  const { ctx, tree, node, canvas, cur: o } = c;
  const target = o.open ? tree.byId.get(o.open) : undefined;
  const inside = target !== undefined && (target === node || canvas.blocks.includes(target) || chainOf(tree, target).includes(node));
  if (!target || !inside || target.level !== "group") return null;
  const w = target.part;
  const links: BoardLinks = { card: (t) => hereOf(c, { ...o, open: target.id, t }), group: (epic) => hereOf(c, { ...o, open: `group/${w?.id ?? ""}/${epic}`, t: null }), task: (x) => (tree.groupOf.has(x.id) && chainOf(tree, tree.groupOf.get(x.id) ?? node).includes(node) ? hereOf(c, { ...o, open: tree.groupOf.get(x.id)?.id ?? null, t: x.id }) : taskHref(mapData(ctx), x)) };
  const board = boardDialog(ctx, target, { mine: o.mine, r: o.r, t: o.t }, links);
  return { label: target.title, html: board.html, after: board.after, closeCard: board.closeCard };
}

/** What the panel beside the canvas shows: the selected block, or the canvas itself when its Details button was pressed. */
function sideOf(c: Ctl): { readonly title: string; readonly html: Raw } | null {
  const { ctx, node, canvas, cur: o } = c;
  if (o.sel === null) return null;
  if (o.sel === node.id) return { title: node.level === "plan" ? "Whole plan" : node.title, html: panelHtml(ctx, canvas, node, false, { keep: keepOf(o), stage: null }) };
  const target = canvas.blocks.find((b) => b.id === o.sel);
  return target ? { title: target.title, html: panelHtml(ctx, canvas, target, true, { keep: keepOf(o), stage: stageCount(node, target, o) }) } : null;
}
const sideKey = (o: Opts): string => `${o.sel}|${o.mine}|${o.r}`;
const sideMarkup = (c: Ctl): Raw => {
  const s = sideOf(c);
  return html`<aside class="zv-side" id="zv-side" data-key="${sideKey(c.cur)}" ${s ? html`aria-label="Details of ${s.title}"` : raw("hidden")}>${s ? html`<button type="button" class="icon-btn zv-sclose" data-act="m-side-close" aria-label="Close the details">×</button><div class="zv-sbody">${s.html}</div>` : ""}</aside>`;
};
/** Draw the panel again when what it is about changed; the same selection keeps the panel (and its scroll) as it is. */
function syncSide(c: Ctl): void {
  const el = document.getElementById("zv-side");
  if (el && el.dataset["key"] !== sideKey(c.cur)) el.outerHTML = sideMarkup(c).value;
}

/** Draw the canvas into `el`: measure the blocks, place them, size the viewport to the screen and hand them to the island. */
function drawCanvas(c: Ctl, m: IslandModule, el: HTMLElement): void {
  try {
    if (Reflect.get(globalThis, "__zoomLayoutFails") === true) throw new Error("the layout was made to fail");
    const first = propsOf(c, c.cur);
    const sizes = m.measureBlocks(el, first.blocks);
    c.lay = m;
    c.placed = m.placeCanvas(c.canvas, sizes);
    c.island = m.mountIsland(el, propsOf(c, c.cur));
  } catch {
    // A canvas that cannot be drawn leaves its blocks as a list, with a way to try again.
    el.innerHTML = `<p class="sv bad zv-fail" role="alert">The map could not be drawn. The list shows the same blocks. <a class="btn sm" href="${hereOf(c, c.cur)}" data-act="m-retry">Try again</a></p><div class="zv-list" id="zv-list">${listOf(c, c.cur).value}</div>`;
  }
}

function refresh(c: Ctl, o: Opts, asList: boolean): void {
  c.cur = o;
  const strip = document.querySelector(".zv-strip");
  if (strip) strip.outerHTML = stripHtml(c.ctx, c.node, c.canvas, c.tree, o, c.at, asList).value;
  const list = document.getElementById("zv-list");
  if (list) list.innerHTML = listOf(c, o).value;
  const lens = document.querySelector<HTMLElement>(".mp-lens");
  lens?.setAttribute("data-href", hereOf(c, { ...o, mine: !o.mine, open: null, t: null }));
  lens?.setAttribute("aria-pressed", o.mine ? "true" : "false");
  c.island?.update(propsOf(c, o));
  syncSide(c);
  syncDialog(host(c));
}
const host = (c: Ctl): DialogHost => ({ content: () => dialogOf(c), key: () => `${c.cur.open}|${c.cur.t}|${c.cur.mine}|${c.cur.r}`, closed: () => closeDialog(c) });

function canvasView(ctx: Ctx, tree: Tree, node: ZNode, at: MapAt, first: Opts): View {
  const canvas = canvasFor(tree, mapData(ctx), node);
  const c: Ctl = { ctx, tree, node, canvas, at, cur: first, island: null, placed: null, lay: null, pushed: false };
  const D = mapData(ctx);
  const asList = listFirst(first);
  const body = html`<div class="zv" data-w="${node.hue ?? ""}" data-level="${node.level}" data-at="${hrefs.map(atOf(node))}">
    ${barHtml(crumbsOf(tree, node, keepOf(first)), { href: hereOf(c, { ...first, mine: !first.mine, open: null, t: null }), on: first.mine })}
    <div class="zv-main">
      ${stripHtml(ctx, node, canvas, tree, first, at, asList)}
      <div class="zv-body">
      ${canvas.blocks.length === 0
        ? html`<div class="mp-empty">${icon("inbox", 28)}<p><strong>${node.level === "plan" ? `This plan has no ${D.words.noun}s yet.` : `Nothing planned in this ${levelWord(D, node)} yet.`}</strong></p>${node.level === "plan" ? html`<p><a href="${hrefs.review()}">Go to your review</a></p>` : ""}</div>`
        : asList
          ? html`<div class="zv-list" id="zv-list" data-view="list">${listOf(c, first)}</div>`
          : html`<div class="zv-canvas" id="zv-canvas" role="region" aria-label="Map of ${node.title}: ${plural(canvas.blocks.length, "block")}. The List button shows the same blocks as text."></div>`}
      ${sideMarkup(c)}</div>
    </div>${raw(dialogMarkup())}</div>`;
  return {
    title: node.level === "plan" ? "Map" : `${node.title} · Map`,
    body,
    after: (root) => {
      wireEntering(root, { enter: (id) => enterBlock(c, id), select: (id) => select(c, id) });
      syncDialog(host(c));
      if (c.cur.at === "asks") document.getElementById("st-asks")?.scrollIntoView({ block: "start" });
      const settle = (): void => focusSelected(root, c.cur.sel);
      const el = root.querySelector<HTMLElement>("#zv-canvas");
      if (!el) return settle();
      const mount = (m: IslandModule): void => {
        // The page may have moved on while the chunk came.
        if (!el.isConnected || c.island !== null) return;
        drawCanvas(c, m, el);
        settle();
      };
      if (loaded) return mount(loaded);
      afterPaint(() => {
        loadIsland().then(mount, () => {
          el.innerHTML = `<p class="sv bad zv-fail" role="alert">The map could not be loaded. <a href="${hereOf(c, { ...c.cur, view: "list" })}" data-replace>Show the list</a>, which has the same blocks.</p>`;
        });
      });
    },
    dispose: () => {
      c.island?.dispose();
      c.island = null;
    },
    // Review marks move the rings and words of the blocks, not their places; the viewport stays where it is.
    onReview: () => {
      for (const slot of document.querySelectorAll<HTMLElement>("#main .rv-slot[data-gate]")) slot.innerHTML = gatePill(ctx.reviews, slot.dataset["gate"] ?? "").value;
      for (const s of document.querySelectorAll<HTMLElement>("#main [data-zstate]")) {
        const n = tree.byId.get(s.dataset["zstate"] ?? "");
        if (n && s.classList.contains("zp-state")) s.innerHTML = stateHtml(stateFor(ctx, n), 28).value;
        else if (n && s.classList.contains("zv-ring")) s.innerHTML = ring(stateFor(ctx, n).counts, 40, "", html`<span class="mp-ic">${icon(n.part?.text.icon ?? "flag", 16)}</span>`).value;
      }
      c.island?.update(propsOf(c, c.cur));
      const list = document.getElementById("zv-list");
      if (list) list.innerHTML = listOf(c, c.cur).value;
      return false;
    },
    update: (next) => {
      if (next.kind !== "map" || !sameAt(next.at, at)) return false;
      const n = optsOf(next.params);
      // The view and the tour are drawn by the page, not patched: the tour opens and closes with the page.
      if (n.view !== c.cur.view || n.tour !== c.cur.tour) return false;
      refresh(c, n, asList);
      return true;
    },
    onKey: (e) => keysOf(e, { tree, node, cur: () => c.cur, island: () => c.island, select: (id) => select(c, id), clearSel: () => location.replace(hereOf(c, { ...c.cur, sel: null })), up: () => goUp(c), lens: () => hereOf(c, { ...c.cur, mine: !c.cur.mine, open: null, t: null }) }),
  };
}

interface KeyState {
  readonly tree: Tree;
  readonly node: ZNode;
  readonly cur: () => Opts;
  readonly island: () => Island | null;
  readonly select: (id: string) => void;
  readonly clearSel: () => void;
  readonly up: () => void;
  readonly lens: () => string;
}
const ARROWS = { ArrowLeft: "left", ArrowRight: "right", ArrowUp: "up", ArrowDown: "down" } as const;

/** Keys the canvas reads: Escape clears the selection, then goes up; Backspace goes up; arrows, Enter and Space work on the focused block. */
function keysOf(e: KeyboardEvent, s: KeyState): boolean {
  const o = s.cur();
  if (e.key === "Escape") {
    if (o.sel) {
      s.clearSel();
      return true;
    }
    s.up();
    return upHref(s.tree, s.node) !== null;
  }
  const a = document.activeElement;
  const block = a instanceof HTMLElement && a.classList.contains("react-flow__node") ? a : null;
  const id = block?.dataset["id"] ?? null;
  if (block && id) {
    if (e.key === "Enter" || e.key === " ") return s.select(id), true;
  }
  const dir = e.key in ARROWS ? ARROWS[e.key as keyof typeof ARROWS] : null;
  if (dir && s.island()?.focusToward(dir)) return true;
  if (!shortcutsOn()) return false;
  if (e.key === "Backspace") return s.up(), true;
  if (e.key === "y") return (location.hash = s.lens()), true;
  return false;
}

/** The element that grows into the next view, and the one it becomes, for a move between a canvas and a block of it. */
export function mapZoom(ctx: Ctx, prev: Route, next: Route): { readonly from: string; readonly to: string } | null {
  if (prev.kind !== "map" || next.kind !== "map") return null;
  const tree = treeOf(ctx);
  const a = resolve(tree, prev.at);
  const b = resolve(tree, next.at);
  if (!a || !b || a === b) return null;
  const sel = (n: ZNode): string => `[data-zoom="${CSS.escape(n.id)}"]`;
  // The block of the outer canvas that holds the inner node.
  const blockOf = (deep: ZNode, top: ZNode): ZNode | undefined => blocksOf(top).find((blk) => chainOf(tree, deep).includes(blk));
  const down = chainOf(tree, b).includes(a) ? blockOf(b, a) : undefined;
  if (down) return { from: sel(down), to: "[data-zoom-head]" };
  const out = chainOf(tree, a).includes(b) ? blockOf(a, b) : undefined;
  return out ? { from: "[data-zoom-head]", to: sel(out) } : null;
}

/** Actions with data-act="m-…". */
export function mapAction(act: string, el: HTMLElement): void {
  // A lens changes what the canvas shows, not where you are: it replaces the address.
  if (act === "m-go" && el.dataset["href"]) location.replace(el.dataset["href"]);
  if (act === "m-sel" && el.dataset["id"]) {
    const r = new URLSearchParams(location.hash.split("?")[1] ?? "");
    r.set("sel", el.dataset["id"]);
    location.hash = `${location.hash.split("?")[0]}?${r.toString()}`;
  }
  if (act === "m-close") {
    const d = document.getElementById("zv-dialog");
    if (d instanceof HTMLDialogElement) d.close();
  }
  if (act === "m-side-close") {
    const r = new URLSearchParams(location.hash.split("?")[1] ?? "");
    r.delete("sel");
    location.replace(r.size > 0 ? `${location.hash.split("?")[0]}?${r.toString()}` : location.hash.split("?")[0] ?? "#/");
  }
  if (act === "m-retry") location.reload();
}
