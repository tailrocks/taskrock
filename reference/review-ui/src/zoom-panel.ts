// The side panel of a canvas: about the block that is selected, or, with none selected, about the node the canvas belongs to.
// It holds what no block has room for: the full line, what the node waits for and unlocks, and the review actions that exist today.
import type { Ctx } from "./ctx";
import { html, join, plural, type Raw } from "./html";
import { icon } from "./icons";
import { labelOf } from "./labels";
import { mapData, type MapData } from "./mapdata";
import { partActions } from "./review-ui";
import { hrefs } from "./router";
import { partPanel, planPanel } from "./story";
import { chipsOf, countsText, levelWord, stateFor, stateHtml, waitText } from "./zoom-blocks";
import { enterHref, type Keep } from "./zoom-nav";
import { neighboursOf, type Canvas, type Neighbour, type ZNode } from "./zoom-tree";

/** The Plan chart names its rows differently from the map; this is the row that shows the same node. */
function planRowOf(n: ZNode): string | null {
  const w = n.part;
  if (!w) return null;
  return n.level === "part" ? `s:${w.id}` : n.level === "area" ? `a:${w.id}:${n.name}` : n.slice ? `e:${w.id}:${n.slice.id}` : null;
}

function relations(waits: readonly Neighbour[], unlocks: readonly Neighbour[], keep: Keep): Raw {
  const list = (items: readonly Neighbour[]): Raw => html`<ul class="zp-rel">${join(items.map((n) => html`<li><a href="${enterHref(n.other, keep)}">${n.other.title}</a> <span class="muted">${waitText(n.waiting)}${n.loop ? ", looping back" : ""}</span></li>`))}</ul>`;
  if (waits.length === 0 && unlocks.length === 0) return html`<p class="zp-ind"><b>Independent.</b> <span class="muted">It waits for nothing and nothing waits for it.</span></p>`;
  return html`${waits.length > 0 ? html`<h3 class="zp-h">Waits for</h3>${list(waits)}` : ""}${unlocks.length > 0 ? html`<h3 class="zp-h">Unlocks</h3>${list(unlocks)}` : ""}`;
}

/** What the whole canvas waits for and unlocks outside itself: its ghosts, with how many tasks are held up. */
function outside(c: Canvas): { readonly waits: readonly Neighbour[]; readonly unlocks: readonly Neighbour[] } {
  const via = (side: "before" | "after"): Neighbour[] =>
    c.ghosts.filter((g) => g.side === side).map((g) => {
      const edges = c.edges.filter((e) => e.from === g.id || e.to === g.id);
      return { id: g.id, from: g.id, to: g.id, other: g.node, waiting: edges.reduce((a, e) => a + e.waiting, 0), blocking: edges.reduce((a, e) => a + e.blocking, 0), links: edges.reduce((a, e) => a + e.links, 0), loop: false };
    });
  return { waits: via("before"), unlocks: via("after") };
}

function tasksPreview(D: MapData, n: ZNode): Raw {
  if (n.level !== "group" || n.tasks.length === 0) return html``;
  const shown = n.tasks.slice(0, 5);
  return html`<h3 class="zp-h">${plural(n.tasks.length, "task")}</h3><ul class="zp-rel">${join(shown.map((t) => html`<li>${labelOf(D, t)}</li>`))}</ul>${n.tasks.length > shown.length ? html`<p class="muted">and ${n.tasks.length - shown.length} more. Open the group to see them all.</p>` : ""}`;
}

export interface PanelOpts {
  readonly keep: Keep;
  readonly stage: number | null;
}

/** The panel of `node`, as a selected block of `c` (a block's own connections) or as the canvas's own node (its outside neighbours). */
export function panelHtml(ctx: Ctx, c: Canvas, node: ZNode, asBlock: boolean, o: PanelOpts): Raw {
  const D = mapData(ctx);
  const rel = asBlock ? neighboursOf(c, node.id) : outside(c);
  const chips = chipsOf(ctx, node, o.stage);
  const row = planRowOf(node);
  const review = node.reviewId
    ? partActions(ctx, { id: node.reviewId, name: node.title, issueIds: node.issueIds })
    : node.level === "area"
      ? html`<p class="muted zp-note">An area has no verdict of its own. Open it to approve its task groups.</p>`
      : html``;
  return html`<div class="zp" data-for="${node.id}">
    <p class="zv-kicker">${levelWord(D, node)}</p>
    <h2 class="zp-title" id="zp-title" tabindex="-1">${node.level === "plan" ? "Whole plan" : node.title}</h2>
    ${node.line && asBlock ? html`<p class="zp-line">${node.line}</p>` : ""}
    <p class="zp-state" data-zstate="${node.id}">${stateHtml(stateFor(ctx, node), 28)}</p>
    <p class="zb-counts">${countsText(D, node)}${chips.length > 0 ? html` · ${join(chips.map((x) => html`<span class="zb-chip">${icon(x.icon, 12)}${x.text}</span>`), " ")}` : ""}</p>
    <p class="zp-acts">${asBlock ? html`<a class="btn btn-primary" href="${enterHref(node, o.keep)}" data-open="${node.id}">${icon("arrow-right", 14)}Open</a>` : ""}${row ? html`<a class="btn" href="${hrefs.plan({ sel: row })}">${icon("roadmap", 14)}Show in plan</a>` : ""}</p>
    ${review}
    ${node.level === "plan" ? html`` : relations(rel.waits, rel.unlocks, o.keep)}
    ${tasksPreview(D, node)}
    ${node.level === "plan" ? planPanel(ctx) : node.level === "part" && node.part ? partPanel(ctx, node.part) : html``}</div>`;
}
