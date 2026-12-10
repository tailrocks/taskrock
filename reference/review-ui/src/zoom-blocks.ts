// What a block says, in words: its title, line, counts and review state, the sentence a screen reader gets, and the same canvas as a list.
// One Canvas value feeds the drawing and the list, so their counts cannot disagree.
import type { Ctx } from "./ctx";
import { html, join, plural, type Raw } from "./html";
import { icon } from "./icons";
import { issuesState, mapData, stateOf, type MapData } from "./mapdata";
import { storyOf } from "./story";
import { groupPill, ring, titleHtml } from "./ui";
import { enterHref, type Keep } from "./zoom-nav";
import { neighboursOf, type Canvas, type Edge, type Ghost, type Neighbour, type ZNode } from "./zoom-tree";
import type { GroupState } from "./groups";

/** The level in the plan's own word: "part" (or "milestone"), "area", "task group". */
export const levelWord = (D: Pick<MapData, "words">, n: ZNode): string => (n.level === "plan" ? "plan" : n.level === "part" ? D.words.noun : n.level === "area" ? "area" : "task group");

/** "274 tasks, 8 areas"; a task group split over several parts says how many of its tasks are here. */
export function countsText(D: Pick<MapData, "words">, n: ZNode): string {
  const tasks = plural(n.tasks.length, "task");
  const first = n.children[0];
  if (n.level === "plan") return `${plural(n.children.length, D.words.noun)}, ${tasks}`;
  if (first) return `${tasks}, ${plural(n.children.length, first.level === "area" ? "area" : "task group")}`;
  const all = n.slice?.epic.children.length ?? 0;
  if (n.tasks.length === 0) return "No tasks written yet";
  return all > n.tasks.length ? `${n.tasks.length} of ${plural(all, "task")} here` : tasks;
}

/** The review state of any node: a part or task group by its ask, an area or the plan by the marks of its issues. */
export const stateFor = (ctx: Ctx, n: ZNode): GroupState => (n.reviewId ? stateOf(ctx, n.reviewId) : null) ?? issuesState(ctx, n.issueIds);

/** The one word and its ring. A node nobody has reviewed says so, since a missing word reads as a missing block. */
export function stateHtml(st: GroupState, size = 36): Raw {
  return html`<span class="zb-ring" aria-hidden="true">${ring(st.counts, size, "")}</span>${st.verdict === "none" ? html`<span class="zb-state muted">Not reviewed</span>` : html`<span class="zb-state">${groupPill(st)}</span>`}`;
}

export interface Chip {
  readonly icon: "person" | "alert" | "flag" | "clock";
  readonly text: string;
}
/** At most two: what only the owner can do, and what puts the node at risk. */
export function chipsOf(ctx: Ctx, n: ZNode, stage: number | null): Chip[] {
  const risks = n.level === "part" && n.part ? storyOf(ctx).risks.filter((r) => r.part === n.part?.id).length : 0;
  return [
    ...(stage !== null ? [{ icon: "clock" as const, text: `In this stage: ${plural(stage, "task")}` }] : []),
    ...(n.yours > 0 ? [{ icon: "person" as const, text: n.yours === 1 ? "1 for you" : `${n.yours} yours` }] : []),
    ...(risks > 0 ? [{ icon: "alert" as const, text: plural(risks, "risk") }] : []),
    ...(n.onPath ? [{ icon: "flag" as const, text: "On the longest path" }] : []),
  ].slice(0, 2);
}

/** "12 tasks wait", "1 task waits". */
export const waitText = (n: number): string => `${plural(n, "task")} ${n === 1 ? "waits" : "wait"}`;
export const edgeText = (e: Edge, D: Pick<MapData, "words">, level: ZNode["level"]): string => (e.loop ? `${waitText(e.waiting)} for a later ${level === "part" ? D.words.noun : level === "area" ? "area" : "task group"}` : waitText(e.waiting));

const names = (list: readonly Neighbour[]): string => list.map((n) => `${n.other.title} (${waitText(n.waiting)})`).join(", ");

/** The sentence under a block's name: what it waits for and what it unlocks, since the arrows are not read. */
export function describe(c: Canvas, id: string): string {
  const { waits, unlocks } = neighboursOf(c, id);
  if (waits.length === 0 && unlocks.length === 0) return "Independent: it waits for nothing and nothing waits for it.";
  return [waits.length > 0 ? `Waits for: ${names(waits)}.` : "", unlocks.length > 0 ? `Unlocks: ${names(unlocks)}.` : ""].filter(Boolean).join(" ");
}

/** The name a screen reader says: "Name, part, 274 tasks, 12 of 273 issues approved, waits for 1, unlocks 5". */
export function nameOf(ctx: Ctx, c: Canvas, n: ZNode): string {
  const D = mapData(ctx);
  const { waits, unlocks } = neighboursOf(c, n.id);
  const st = stateFor(ctx, n);
  const review = st.verdict === "none" ? "not reviewed" : `${st.counts.approved} of ${st.counts.total} issues approved`;
  return `${n.title}, ${levelWord(D, n)}, ${countsText(D, n)}, ${review}, waits for ${waits.length}, unlocks ${unlocks.length}`;
}

export interface BlockOpts {
  readonly keep: Keep;
  /** Tasks of the stage on screen, or null when no stage is chosen. */
  readonly stage: number | null;
}
/** The inside of a block of the canvas: ring and state, the title that is a link, its line, its counts and chips. */
export function blockHtml(ctx: Ctx, n: ZNode, o: BlockOpts): Raw {
  const D = mapData(ctx);
  const chips = chipsOf(ctx, n, o.stage);
  return html`<div class="zb-top">${stateHtml(stateFor(ctx, n))}</div>
    <h3 class="zb-title"><a class="zb-link" href="${enterHref(n, o.keep)}">${titleHtml(n.title)}</a></h3>
    ${n.line ? html`<p class="zb-line">${titleHtml(n.line)}</p>` : ""}
    <p class="zb-counts">${countsText(D, n)}</p>
    ${chips.length > 0 ? html`<p class="zb-chips">${join(chips.map((c) => html`<span class="zb-chip">${icon(c.icon, 12)}${c.text}</span>`))}</p>` : ""}`;
}

/** An outside neighbour: dashed, its name as a link to its own canvas, and how many tasks are held up between it and this canvas. */
export function ghostHtml(D: Pick<MapData, "words">, g: Ghost, c: Canvas, keep: Keep): Raw {
  const n = g.node;
  const e = c.edges.filter((x) => x.from === g.id || x.to === g.id).reduce((a, x) => a + x.waiting, 0);
  return html`<p class="zg-kind">${g.side === "before" ? "Comes first" : "Waits for this"} · ${levelWord(D, n)}</p>
    <h3 class="zb-title"><a class="zb-link" href="${enterHref(n, keep)}">${n.title}</a></h3>
    <p class="zb-counts">${waitText(e)}</p>`;
}

// ---- the list: the same canvas, as text
const idOf = (id: string, c: Canvas): ZNode | undefined => c.blocks.find((b) => b.id === id) ?? c.ghosts.find((g) => g.id === id)?.node;

/** Every connection of the canvas, strongest first: never limited to the arrows that were drawn. */
function connectionsTable(c: Canvas, D: Pick<MapData, "words">): Raw {
  if (c.edges.length === 0) return html`<p class="muted">Nothing here waits for anything else.</p>`;
  const row = (e: Edge): Raw => html`<tr class="${e.loop ? "is-loop" : ""}"><td>${idOf(e.from, c)?.title ?? ""}</td><td>${idOf(e.to, c)?.title ?? ""}</td><td>${edgeText(e, D, c.node.level)}</td><td>${plural(e.blocking, "task")}</td></tr>`;
  return html`<div class="table-wrap"><table class="zl-table"><caption class="visually-hidden">Connections, strongest first</caption>
    <thead><tr><th scope="col">From</th><th scope="col">To</th><th scope="col">Tasks wait</th><th scope="col">Held up by</th></tr></thead>
    <tbody>${join(c.edges.map(row))}</tbody></table></div>`;
}

export function listHtml(ctx: Ctx, c: Canvas, o: BlockOpts & { readonly selected: string | null; readonly dim: (n: ZNode) => boolean }): Raw {
  const D = mapData(ctx);
  const item = (n: ZNode): Raw => {
    const st = stateFor(ctx, n);
    const chips = chipsOf(ctx, n, o.stage);
    return html`<li class="zl-item${o.selected === n.id ? " is-selected" : ""}${o.dim(n) ? " is-dim" : ""}" data-zoom="${n.id}">
      <h3 class="zb-title"><a class="zb-link" href="${enterHref(n, o.keep)}">${n.title}</a></h3>
      ${n.line ? html`<p class="zb-line">${titleHtml(n.line)}</p>` : ""}
      <p class="zb-counts">${countsText(D, n)} · ${st.verdict === "none" ? "Not reviewed" : groupPill(st)}${chips.length > 0 ? html` · ${join(chips.map((x) => html`<span class="zb-chip">${icon(x.icon, 12)}${x.text}</span>`), " ")}` : ""}</p>
      <p class="zl-rel muted">${describe(c, n.id)}</p>
      <button type="button" class="btn sm" data-act="m-sel" data-id="${n.id}" aria-pressed="${o.selected === n.id ? "true" : "false"}">Details</button>
    </li>`;
  };
  const outside = (side: Ghost["side"], heading: string): Raw => {
    const gs = c.ghosts.filter((g) => g.side === side);
    return gs.length === 0 ? html`` : html`<h3 class="zl-h">${heading}</h3><ul class="zl-ghosts">${join(gs.map((g) => html`<li><a href="${enterHref(g.node, o.keep)}">${g.node.title}</a> <span class="muted">${waitText(c.edges.filter((e) => e.from === g.id || e.to === g.id).reduce((a, e) => a + e.waiting, 0))}</span></li>`))}</ul>`;
  };
  return html`<ul class="zl-items">${join(c.blocks.map(item))}</ul>
    ${outside("before", "Comes first")}${outside("after", "Waits for this")}
    <h3 class="zl-h">Connections</h3>${connectionsTable(c, D)}`;
}
