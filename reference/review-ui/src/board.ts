import type { Ctx, View } from "./ctx";
import { html, join, plural, type Raw } from "./html";
import { icon } from "./icons";
import { wireCanvas, type Edge, type Graph } from "./map-edges";
import { depths, isOwner, mapData, sliceState, type MapData, type Slice } from "./mapdata";
import type { Issue } from "./model";
import { clip, fullLabelOf, labelOf, refOf, shortTitle, taskHref } from "./labels";
import { summaryOf } from "./summaries";
import { shortcutsOn } from "./mode";
import { approveIssues, openReview, partActions, reviewActions } from "./review-ui";
import { hrefs, type MapAt, type Route } from "./router";
import type { ReviewStatus } from "./schema";
import { issueWords, markPill, titleHtml } from "./ui";
import { barHtml, crumbsOf, upHref, type Keep } from "./zoom-nav";
import type { Tree, ZNode } from "./zoom-tree";

// The board of one task group (#/map/<part>/<plan>/<epic>): its tasks in steps, what each needs, and the task card. The last level of the map.
// See VISUAL-DESIGN.md for why it looks like this.

export interface BoardOpts {
  readonly mine: boolean;
  /** W1 only: the release whose tasks are not dotted. */
  readonly r: string | null;
  /** The task whose card is open. */
  readonly t: string | null;
}
type Opts = BoardOpts;
export const optsOf = (p: URLSearchParams): Opts => ({ mine: p.get("mine") === "1", r: p.get("r"), t: p.get("t") });
const q = (o: Keep & { readonly t?: string | null }): Record<string, string | null> => ({ ...o });
/** What stays in the URL when you move between levels. */
const keepOf = (o: Opts): Keep => ({ mine: o.mine ? "1" : null, r: o.r });

let lastCard: string | null = null;

/** "A, B +2" from names, at most two shown. */
const nameList = (names: readonly string[]): string => `${names.slice(0, 2).map(plain).join(", ")}${names.length > 2 ? ` +${names.length - 2}` : ""}`;
/** Code quotes only make sense where the text is styled. */
const plain = (s: string): string => s.replace(/`/g, "");

/** One line on what a task does: the owner note, or the Outcome without the sentence that repeats the title. */
function whatItDoes(D: MapData, t: Issue): string {
  const note = D.ownerNote.get(t.id);
  if (note) return note;
  const outcome = summaryOf(t.id);
  const title = shortTitle(t).replace(/[.…]+$/, "");
  const rest = outcome.startsWith(title) ? outcome.slice(title.length).replace(/^[.:;,]?\s*/, "") : outcome;
  return clip(rest, 180) || shortTitle(t);
}

/** Up to three tasks, then the rest behind "Show all N". */
function taskList(D: MapData, list: readonly Issue[], empty: string, hrefOf: (x: Issue) => string): Raw {
  if (list.length === 0) return html`<p class="mp-none">${empty}</p>`;
  const item = (x: Issue): Raw => {
    const w = D.waveOf.get(x.id);
    return html`<li><a href="${hrefOf(x)}" ${w ? html`data-w="${w.hue}"` : ""}><span class="mp-wdot" aria-hidden="true"></span><span class="mp-link-t">${titleHtml(labelOf(D, x))}</span>${w ? html`<span class="mp-ref">${w.id}</span>` : ""}</a></li>`;
  };
  const head = list.slice(0, 3);
  const rest = list.slice(3);
  return html`<ul class="mp-links">${join(head.map(item))}</ul>${rest.length > 0 ? html`<details class="mp-more-d"><summary>Show all ${list.length}</summary><ul class="mp-links">${join(rest.map(item))}</ul></details>` : ""}`;
}

/** The task card: a side panel on wide screens, a half sheet on narrow ones. Its header and its footer stay in view. */
function card(ctx: Ctx, D: MapData, t: Issue, closeHref: string, hrefOf: (x: Issue) => string): Raw {
  const w = D.waveOf.get(t.id);
  const rel = w?.releases.find((r) => r.taskIds.has(t.id));
  const relaxed = D.relaxedOut(t);
  const label = labelOf(D, t);
  return html`<a class="mp-scrim" href="${closeHref}" data-close tabindex="-1" aria-hidden="true"></a>
  <aside class="mp-card" aria-labelledby="mp-card-h" ${w ? html`data-w="${w.hue}"` : ""}>
    <span class="mp-grip" aria-hidden="true"></span>
    <header class="mp-card-head">
      <div class="mp-card-top">${t.kind === "Bug" ? html`<span class="mp-bug">${icon("alert", 12)}Bug</span>` : ""}${isOwner(t) ? html`<span class="mp-you-badge">${icon("person", 12)}Yours</span>` : ""}${w ? html`<span class="mp-card-where">${rel ? rel.name : w.text.label}</span>` : ""}<a class="icon-btn mp-close" href="${closeHref}" data-close aria-label="Close the task card">${icon("x", 16)}</a></div>
      <h2 id="mp-card-h" tabindex="-1">${titleHtml(fullLabelOf(D, t))}</h2>
    </header>
    <div class="mp-card-body">
      <p class="mp-what">${titleHtml(whatItDoes(D, t))}</p>
      <h3 class="mp-card-h3">${icon("arrow-left", 14)}Needs</h3>${taskList(D, D.needs(t), "Nothing. It can start now.", hrefOf)}
      ${relaxed > 0 ? html`<p class="mp-none">The plan drops ${plural(relaxed, "more link")} so this can start sooner.</p>` : ""}
      <h3 class="mp-card-h3">${icon("arrow-right", 14)}Unlocks</h3>${taskList(D, D.unlocks(t), "Nothing waits for it.", hrefOf)}
      <details class="mp-details"><summary>Details</summary><dl class="mp-facts"><dt>Repo</dt><dd><code>${t.repoFull}</code></dd><dt>ID</dt><dd><code>${refOf(t)}</code></dd></dl></details>
    </div>
    <footer class="mp-card-foot">${reviewActions(ctx, t.id, label)}<a class="btn btn-primary mp-full" href="${hrefs.issue(t, { in: w ? `g:${w.slices.find((x) => x.issueIds.includes(t.id))?.reviewId ?? w.reviewId}` : null })}">${icon("issue-open", 14)}Open as page</a></footer>
  </aside>`;
}

function cardFocus(root: HTMLElement, t: string | null): void {
  if (t && t !== lastCard) root.querySelector<HTMLElement>("#mp-card-h")?.focus({ preventScroll: true });
  else if (!t && lastCard) root.querySelector<HTMLElement>(`[data-t="${CSS.escape(lastCard)}"]`)?.focus({ preventScroll: true });
  lastCard = t;
}

/** Card links switch cards without piling up history; the first card pushes, so Back closes it. */
function wireCardLinks(root: HTMLElement, cardOpen: boolean): void {
  root.addEventListener("click", (e) => {
    const a = e.target instanceof Element ? e.target.closest<HTMLAnchorElement>("a[data-close], a[data-t]") : null;
    if (!a || e.metaKey || e.ctrlKey || e.shiftKey) return;
    if (a.hasAttribute("data-close") || cardOpen) {
      e.preventDefault();
      location.replace(a.href);
    }
  });
}

function sameBoard(at: MapAt, o: Opts, next: Route): boolean {
  if (next.kind !== "map" || next.at.kind !== "group" || at.kind !== "group") return false;
  const n = optsOf(next.params);
  return n.mine === o.mine && n.r === o.r && next.at.part === at.part && next.at.epic === at.epic;
}

function keys(root: HTMLElement, ctx: Ctx, closeHref: string | null, upHref: string | null, lens: string) {
  return (e: KeyboardEvent): boolean => {
    const a = document.activeElement;
    if (e.key === "Escape") {
      if (closeHref) location.replace(closeHref);
      else if (upHref) location.hash = upHref;
      return closeHref !== null || upHref !== null;
    }
    if (e.key === "y") {
      location.hash = lens;
      return true;
    }
    if (!(a instanceof HTMLElement) || !a.classList.contains("mp-node")) return false;
    if (["ArrowRight", "ArrowDown", "ArrowLeft", "ArrowUp"].includes(e.key)) {
      const list = [...root.querySelectorAll<HTMLElement>(".mp-canvas .mp-node")];
      const i = list.indexOf(a) + (e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : -1);
      list[Math.max(0, Math.min(list.length - 1, i))]?.focus();
      return true;
    }
    const status: ReviewStatus | null = e.key === "a" ? "approved" : e.key === "r" ? "change" : e.key === "q" ? "question" : null;
    const id = a.closest<HTMLElement>("[data-node]")?.dataset["reviewId"];
    if (!status || !id || !ctx.reviews.online || !shortcutsOn()) return false;
    const what = a.querySelector(".mp-tile-label, .mp-chip-t, .mp-stop-label")?.textContent ?? id;
    // A part or a task group takes an ask (or approves everything in it); an issue takes a verdict.
    const group = mapData(ctx).groupIssues.get(id);
    if (group) {
      if (status === "approved") void approveIssues(ctx, what, group, id);
      else {
        ctx.reviews.setAsk(id, status);
        openReview(ctx, "ask", id, what);
      }
    } else if (status === "approved") void approveIssues(ctx, what, [id]);
    else {
      ctx.reviews.setVerdict(id, status);
      openReview(ctx, "mark", id, what);
    }
    return true;
  };
}

function frame(bar: Raw, body: Raw, cardHtml: Raw): Raw {
  return html`${bar}<div class="mp-body ${cardHtml.value ? "has-card" : ""}"><div class="mp-main">${body}</div>${cardHtml}</div>`;
}

function after(g: Graph, o: Opts) {
  return (root: HTMLElement): void => {
    const page = root.querySelector<HTMLElement>(".mp");
    if (page) wireCardLinks(page, o.t !== null && root.querySelector(".mp-card") !== null);
    wireCanvas(root, g);
    cardFocus(root, root.querySelector(".mp-card") ? o.t : null);
  };
}

/** Where the board's own links go: the same board with a task's card open or shut, and another task group's board. A page and a dialog over the map each have their own. */
export interface BoardLinks {
  readonly card: (t: string | null) => string;
  readonly group: (epic: string) => string;
  /** Where a task named in a card leads: its card here when it is on this board, else wherever the page can show it. */
  readonly task: (x: Issue) => string;
}
interface Built {
  readonly page: Raw;
  readonly sel: Issue | undefined;
  readonly graph: Graph;
  readonly D: MapData;
}

/** The board of one task group, whether it is a page or fills a dialog: its header with what it needs and unlocks, the verdict buttons and the numbered steps. */
function buildBoard(ctx: Ctx, node: ZNode, o: Opts, go: BoardLinks): Built {
  const D = mapData(ctx);
  const { part: w, slice: s } = node;
  if (!w || !s) throw new Error(`${node.id} is not a task group`);
  const rel = w.releases.find((r) => r.label === o.r) ?? null;
  const tasks = s.tasks.filter((t) => !o.mine || isOwner(t));
  const depth = depths(tasks, D.needs);
  const steps: Issue[][] = [];
  for (const t of [...tasks].sort((a, b) => a.order - b.order)) {
    const d = depth.get(t.id) ?? 0;
    (steps[d] ??= []).push(t);
  }
  const inside = new Set(tasks.map((t) => t.id));
  const links = new Map<string, Map<string, number>>();
  const base: Edge[] = [];
  for (const t of tasks) {
    for (const b of D.needs(t)) {
      if (!inside.has(b.id)) continue;
      const row = links.get(b.id) ?? new Map<string, number>();
      row.set(t.id, 1);
      links.set(b.id, row);
      base.push({ from: b.id, to: t.id, kind: "dep" });
    }
  }
  const sel = o.t && inside.has(o.t) ? tasks.find((t) => t.id === o.t) : undefined;
  const relOf = (t: Issue): string => w.releases.find((r) => r.taskIds.has(t.id))?.name ?? "";
  // Two tasks of one group can carry the same name (one for each side of a change): those say which repository and which key they are.
  const names = new Map<string, number>();
  for (const t of tasks) names.set(labelOf(D, t), (names.get(labelOf(D, t)) ?? 0) + 1);
  const chip = (t: Issue): Raw => {
    const twin = (names.get(labelOf(D, t)) ?? 0) > 1;
    const off = rel !== null && !rel.taskIds.has(t.id);
    const need = D.needs(t);
    const near = need.filter((b) => inside.has(b.id)).map((b) => labelOf(D, b));
    const far = need.length - near.length;
    const needText = near.length > 0 || far > 0 ? `${nameList(near)}${far > 0 ? `${near.length > 0 ? " · " : ""}${far} in other groups` : ""}` : "nothing, starts first";
    return html`<li><a class="mp-node mp-chip ${isOwner(t) ? "is-you" : ""} ${off ? "is-off" : ""} ${t === sel ? "is-selected" : ""}" href="${go.card(t.id)}" data-node="${t.id}" data-t="${t.id}" data-review-id="${t.id}" title="${refOf(t)}" ${t === sel ? html`aria-current="true"` : ""}>
      <span class="mp-chip-top">${relOf(t) ? html`<span class="mp-rel">${relOf(t)}</span>` : ""}${t.kind === "Bug" ? html`<span class="mp-bug">${icon("alert", 12)}Bug</span>` : ""}${isOwner(t) ? html`<span class="mp-you">${icon("person", 12)}Yours</span>` : ""}<span class="rv-slot" data-for="${t.id}">${markPill(ctx.reviews, t.id)}</span></span>
      <span class="mp-chip-t" title="${plain(fullLabelOf(D, t))}">${titleHtml(labelOf(D, t))}</span>${twin ? html`<span class="mp-twin">${t.repoFull.split("/").pop() ?? ""} · ${refOf(t)}</span>` : ""}
      <span class="mp-chip-rel" title="${needText}"><b>Needs</b> ${needText}</span></a></li>`;
  };
  const list = html`<ol class="mp-steps">${join(steps.map((row, i) => html`<li class="mp-step"><span class="mp-step-n" aria-hidden="true">${i + 1}</span><div class="mp-step-body"><h2 class="mp-step-h ${i === 0 ? "" : "visually-hidden"}">Step ${i + 1}${i === 0 ? html` <span>can start first</span>` : ""}</h2><ul class="mp-chips">${join(row.map(chip))}</ul></div></li>`))}</ol>`;
  const p = D.productOf(s.epic.plan);
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const g: Graph = {
    base,
    links,
    layout: "rows",
    selected: sel?.id ?? null,
    note: (f, needs, unlocks) => {
      const t = f ? byId.get(f) : undefined;
      if (!t) return html`Steps follow the dependencies: a task waits only for tasks above it. Point at one to light its links; open it for its card.`;
      const names = (ids: readonly string[]): string => (ids.length > 0 ? ids.map((id) => plain(labelOf(D, byId.get(id) ?? t))).join(", ") : "nothing here");
      return html`<strong>${titleHtml(labelOf(D, t))}</strong> <span class="mp-note-n">Needs ${names(needs)}. Unlocks ${names(unlocks)}.</span>`;
    },
  };
  // What this group needs and unlocks, as other task groups.
  const groups = (pick: (t: Issue) => readonly Issue[]): Slice[] => {
    const seen = new Map<string, Slice>();
    for (const t of s.tasks) for (const x of pick(t)) {
      const sl = D.sliceOf.get(x.id);
      if (sl && sl.id !== s.id && D.waveOf.get(x.id) === w) seen.set(sl.id, sl);
    }
    return [...seen.values()];
  };
  const groupLinks = (list2: readonly Slice[], none: string): Raw => (list2.length > 0 ? join(list2.slice(0, 4).map((x) => html`<a href="${go.group(x.id)}">${x.label}</a>`), ", ") : html`<span class="muted">${none}</span>`);
  const needG = groups(D.needs);
  const unlG = groups(D.unlocks);
  const you = tasks.filter(isOwner).length;
  const ss = sliceState(ctx, s);
  const page = html`
    <div class="mp-page">
      <header class="mp-head" data-zoom-head>
        <span class="mp-ic mp-ic-lg" aria-hidden="true">${icon(p.icon, 28)}</span>
        <div class="mp-head-text"><p class="mp-kicker">${p.name}</p><h1>${s.label}</h1>${s.line ? html`<p class="mp-goal">${titleHtml(s.line)}</p>` : ""}
          <p class="mp-meta">${plural(tasks.length, "task")} · ${plural(steps.length, "step")}${you > 0 ? html` · <span class="mp-you">${icon("person", 12)}${you} for you</span>` : ""}${ss.counts.total - ss.counts.unmarked > 0 ? html` · <span data-words>${issueWords(ss.counts)}</span>` : ""}${rel ? ` · dotted tasks are not in ${rel.name}` : ""}</p>
          <p class="mp-epic-rel"><span><b>Needs</b> ${groupLinks(needG, "nothing in other task groups")}</span><span><b>Unlocks</b> ${groupLinks(unlG, "nothing in other task groups")}</span></p></div>
      </header>
      <div class="mp-split"><aside class="mp-split-side" aria-label="Your verdict"><div class="mp-head-rv">${partActions(ctx, { id: s.reviewId, name: s.label, issueIds: s.issueIds })}</div></aside><div class="mp-split-main">
      ${tasks.length === 0 ? html`<div class="mp-empty">${icon("person", 28)}<p><strong>Nothing for you in this task group.</strong></p></div>` : html`<div class="mp-canvas mp-steps-wrap"><svg class="mp-edges" aria-hidden="true"></svg>${list}</div><p class="mp-note"></p>`}
      </div></div>
    </div>`;
  return { page, sel, graph: g, D };
}

const patchWords = (ctx: Ctx, s: Slice): (() => boolean) => () => {
  const meta = document.querySelector(".mp-meta [data-words]");
  if (meta) meta.textContent = issueWords(sliceState(ctx, s).counts);
  return false;
};

/** The board as a page of its own: its address is the group's, with the bar of crumbs above it. */
export function boardView(ctx: Ctx, tree: Tree, node: ZNode, params: URLSearchParams): View {
  const o = optsOf(params);
  const { part: w, slice: s } = node;
  if (!w || !s) throw new Error(`${node.id} is not a task group`);
  const at: MapAt = { kind: "group", part: w.id, epic: s.id };
  const keep = keepOf(o);
  const D = mapData(ctx);
  const links: BoardLinks = { card: (t) => hrefs.map(at, q({ ...keep, t })), group: (epic) => hrefs.map({ kind: "group", part: w.id, epic }, q(keep)), task: (x) => taskHref(D, x) };
  const b = buildBoard(ctx, node, o, links);
  const closeHref = links.card(null);
  const lens = hrefs.map(at, q({ ...keep, mine: o.mine ? null : "1" }));
  const bar = barHtml(crumbsOf(tree, node, keep), { href: lens, on: o.mine });
  return {
    title: `${s.label} · Map`,
    body: html`<div class="mp mp-l2" data-w="${w.hue}" data-at="${hrefs.map(at)}">${frame(bar, b.page, b.sel ? card(ctx, b.D, b.sel, closeHref, links.task) : html``)}</div>`,
    after: after(b.graph, o),
    onReview: patchWords(ctx, s),
    onKey: keys(document.body, ctx, b.sel ? closeHref : null, upHref(tree, node, keep), lens),
    keep: (next) => sameBoard(at, o, next),
  };
}

/** The board inside a dialog over a canvas: the same screen, with the address of the canvas it sits on. */
export function boardDialog(ctx: Ctx, node: ZNode, o: Opts, links: BoardLinks): { readonly html: Raw; readonly after: (root: HTMLElement) => void; readonly onReview: () => boolean; readonly closeCard: string | null } {
  const { part: w, slice: s } = node;
  if (!w || !s) throw new Error(`${node.id} is not a task group`);
  const b = buildBoard(ctx, node, o, links);
  return {
    html: html`<div class="mp mp-dlg" data-w="${w.hue}">${frame(html``, b.page, b.sel ? card(ctx, b.D, b.sel, links.card(null), links.task) : html``)}</div>`,
    after: after(b.graph, o),
    onReview: patchWords(ctx, s),
    closeCard: b.sel ? links.card(null) : null,
  };
}
