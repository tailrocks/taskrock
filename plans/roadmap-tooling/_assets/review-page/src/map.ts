import type { Ctx, View } from "./ctx";
import { html, join, plural, type Raw, num } from "./html";
import { icon } from "./icons";
import { wireCanvas, type Edge, type Graph } from "./map-edges";
import { depths, isOwner, longestChain, mapData, overallTally, waveTally, type MapData, type Release, type Slice, type Wave, waveText } from "./mapdata";
import type { Issue } from "./model";
import { clip, refOf, shortTitle } from "./proposal";
import { shortcutsOn } from "./mode";
import { openReview, partActions, reviewActions } from "./review-ui";
import { hrefs, type MapAt, type Route } from "./router";
import type { ReviewStatus } from "./schema";
import { markPill, ring, tallyWords, titleHtml } from "./ui";

// The map (#/ and #/map): the waves as a journey, zoomable into a wave and into a task group.
// See VISUAL-DESIGN.md for why it looks like this. UX-REVIEW.md lists what changed in the second version.

interface Opts {
  readonly mine: boolean;
  /** W1 only: the release on screen, "all", or null for the first one. */
  readonly r: string | null;
  /** The task whose card is open. */
  readonly t: string | null;
  /** Lanes (areas) opened beyond the first ones, and "show everything". */
  readonly open: readonly string[];
  readonly all: boolean;
}
const optsOf = (p: URLSearchParams): Opts => ({ mine: p.get("mine") === "1", r: p.get("r"), t: p.get("t"), open: (p.get("open") ?? "").split(",").filter(Boolean), all: p.get("all") === "1" });
const q = (o: { mine: boolean; r?: string | null; t?: string | null; open?: readonly string[]; all?: boolean }): Record<string, string | null> => ({
  r: o.r ?? null,
  mine: o.mine ? "1" : null,
  t: o.t ?? null,
  open: o.open && o.open.length > 0 ? o.open.join(",") : null,
  all: o.all ? "1" : null,
});
/** What stays in the URL when you move between levels. */
const keepOf = (o: Opts): { mine: boolean; r: string | null; open: readonly string[]; all: boolean } => ({ mine: o.mine, r: o.r, open: o.open, all: o.all });

/** The most boxes a wave shows before the rest of its areas fold into one line each. */
const BOX_CAP = 12;

let lastCard: string | null = null;

// ---- shared pieces
const waveTag = (w: Wave): Raw => html`<span class="mp-wtag">${w.id}</span>`;
/** "W1 Atlas on 3 chains"; a plan whose wave label is its code ("v0.5.3") says it once. */
export const waveName = (w: Wave): Raw => (w.text.label === w.id ? html`${w.id}` : html`${waveTag(w)}${w.text.label}`);
const waveChip = (w: Wave): Raw => html`<span class="mp-wchip" data-w="${w.hue}" title="${waveText(w)}">${w.id}</span>`;
const chips = (list: readonly Wave[], none: string): Raw => (list.length > 0 ? join(list.map(waveChip), " ") : html`<span class="muted">${none}</span>`);

function toolbar(D: MapData, at: MapAt, o: Opts, crumbs: readonly { href: string | null; label: string }[], current: Wave | null): Raw {
  const up = crumbs.length > 1 ? crumbs[crumbs.length - 2] : undefined;
  const lens = hrefs.map(at, q({ ...keepOf(o), mine: !o.mine }));
  const mini = current
    ? html`<ol class="mp-mini" aria-label="${D.words.Noun}s">${join(D.waves.map((w) => html`<li><a href="${hrefs.map({ level: 1, wave: w.id }, q({ mine: o.mine }))}" data-w="${w.hue}" aria-label="${waveText(w)}" title="${waveText(w)}" ${w === current ? html`aria-current="page"` : ""}><span class="mp-mini-dot"></span>${w === current ? html`<span class="mp-mini-t">${w.id}</span>` : ""}</a></li>`))}</ol>`
    : "";
  return html`<div class="mp-bar"><div class="mp-bar-in">
    ${up?.href ? html`<a class="btn sm mp-back" href="${up.href}">${icon("arrow-left", 14)}Back</a>` : ""}
    <nav class="mp-crumbs" aria-label="Breadcrumb"><ol>${join(crumbs.map((c) => html`<li>${c.href ? html`<a href="${c.href}">${c.label}</a>` : html`<span aria-current="page">${c.label}</span>`}</li>`))}</ol></nav>
    <button type="button" class="btn sm" data-act="g-open" title="What the words on this page mean">${icon("question", 14)}Words</button>
    <button type="button" class="btn sm mp-lens" data-act="m-go" data-href="${lens}" aria-pressed="${o.mine ? "true" : "false"}" title="Show only the tasks only you can do (key y)">${icon("person", 14)}Your tasks</button>
    ${mini}
  </div></div>`;
}

const crumbBig = (o: Opts, here: boolean): { href: string | null; label: string } => ({ href: here ? null : hrefs.map({ level: 0 }, q({ mine: o.mine })), label: "Big picture" });

/** Where a task lives on the map. */
export function taskHref(D: MapData, t: Issue): string {
  const w = D.waveOf.get(t.id);
  const s = D.sliceOf.get(t.id);
  if (!w || !s) return hrefs.issue(t);
  if (w.owner === w.tasks.length) return hrefs.map({ level: 1, wave: w.id }, { t: t.id });
  return hrefs.map({ level: 2, wave: w.id, epic: s.id }, { t: t.id });
}

/** A short name for a task: the written label or note of an owner task, else its title. */
const labels = new WeakMap<Issue, string>();
export function labelOf(D: MapData, t: Issue): string {
  const hit = labels.get(t);
  if (hit !== undefined) return hit;
  const note = D.ownerNote.get(t.id);
  const made = D.ownerLabel(t.id) ?? (note ? clip(note.split(/(?<=\.)\s/)[0] ?? note, 70) : shortTitle(t));
  labels.set(t, made);
  return made;
}

/** One line on what a task does: the owner note, or the Outcome without the sentence that repeats the title. */
function whatItDoes(D: MapData, t: Issue): string {
  const note = D.ownerNote.get(t.id);
  if (note) return note;
  const outcome = t.summary;
  const title = shortTitle(t).replace(/[.…]+$/, "");
  const rest = outcome.startsWith(title) ? outcome.slice(title.length).replace(/^[.:;,]?\s*/, "") : outcome;
  return clip(rest, 180) || shortTitle(t);
}

/** Up to three tasks, then the rest behind "Show all N". */
function taskList(D: MapData, list: readonly Issue[], empty: string): Raw {
  if (list.length === 0) return html`<p class="mp-none">${empty}</p>`;
  const item = (x: Issue): Raw => {
    const w = D.waveOf.get(x.id);
    return html`<li><a href="${taskHref(D, x)}" ${w ? html`data-w="${w.hue}"` : ""}><span class="mp-wdot" aria-hidden="true"></span><span class="mp-link-t">${titleHtml(labelOf(D, x))}</span>${w ? html`<span class="mp-ref">${w.id}</span>` : ""}</a></li>`;
  };
  const head = list.slice(0, 3);
  const rest = list.slice(3);
  return html`<ul class="mp-links">${join(head.map(item))}</ul>${rest.length > 0 ? html`<details class="mp-more-d"><summary>Show all ${list.length}</summary><ul class="mp-links">${join(rest.map(item))}</ul></details>` : ""}`;
}

/** The task card: a side panel on wide screens, a half sheet on narrow ones. Its header and its footer stay in view. */
function card(ctx: Ctx, D: MapData, t: Issue, closeHref: string): Raw {
  const w = D.waveOf.get(t.id);
  const rel = w?.releases.find((r) => r.taskIds.has(t.id));
  const relaxed = D.relaxedOut(t);
  const label = labelOf(D, t);
  return html`<a class="mp-scrim" href="${closeHref}" data-close tabindex="-1" aria-hidden="true"></a>
  <aside class="mp-card" aria-labelledby="mp-card-h" ${w ? html`data-w="${w.hue}"` : ""}>
    <span class="mp-grip" aria-hidden="true"></span>
    <header class="mp-card-head">
      <div class="mp-card-top">${isOwner(t) ? html`<span class="mp-you-badge">${icon("person", 12)}Yours</span>` : ""}${w ? html`<span class="mp-card-where">${waveTag(w)}${rel ? `${rel.name}` : w.text.label}</span>` : ""}<a class="icon-btn mp-close" href="${closeHref}" data-close aria-label="Close the task card">${icon("x", 16)}</a></div>
      <h2 id="mp-card-h" tabindex="-1">${titleHtml(label)}</h2>
    </header>
    <div class="mp-card-body">
      <p class="mp-what">${titleHtml(whatItDoes(D, t))}</p>
      <h3 class="mp-card-h3">${icon("arrow-left", 14)}Needs</h3>${taskList(D, D.needs(t), "Nothing. It can start now.")}
      ${relaxed > 0 ? html`<p class="mp-none">The plan drops ${plural(relaxed, "more link")} so this can start sooner.</p>` : ""}
      <h3 class="mp-card-h3">${icon("arrow-right", 14)}Unlocks</h3>${taskList(D, D.unlocks(t), "Nothing waits for it.")}
      <dl class="mp-facts"><dt>Repo</dt><dd><code>${t.repoFull}</code></dd><dt>ID</dt><dd><code>${refOf(t)}</code></dd></dl>
    </div>
    <footer class="mp-card-foot">${reviewActions(ctx, t.id, label)}<a class="btn btn-primary mp-full" href="${hrefs.issue(t)}">${icon("issue-open", 14)}Full details</a></footer>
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

function sameStage(at: MapAt, o: Opts, next: Route): boolean {
  if (next.kind !== "map" || next.at.level !== at.level) return false;
  const n = optsOf(next.params);
  if (n.mine !== o.mine || n.r !== o.r || n.all !== o.all || n.open.join(",") !== o.open.join(",")) return false;
  if (at.level === 0) return true;
  if (next.at.level === 0 || next.at.wave !== at.wave) return false;
  return at.level !== 2 || (next.at.level === 2 && next.at.epic === at.epic);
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
    ctx.reviews.setVerdict(id, status);
    if (status !== "approved") openReview(ctx, id, a.querySelector(".mp-tile-label, .mp-chip-t, .mp-stop-label")?.textContent ?? id);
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

/** "Your review": the one progress count, with where to go next. */
function reviewStrip(ctx: Ctx): Raw {
  const D = mapData(ctx);
  const t = overallTally(ctx);
  const done = t.approved + t.change + t.question;
  const parts = [t.change > 0 ? plural(t.change, "change asked", "changes asked") : "", t.question > 0 ? plural(t.question, "question") : "", t.stale > 0 ? `${t.stale} out of date` : ""].filter(Boolean);
  const attention = t.change + t.question + t.stale;
  return html`<section class="mp-review" id="mp-progress" aria-label="Your review">
    ${ring(t, 52, tallyWords(t, "task groups"), html`<span>${t.total === 0 ? 0 : Math.round((done / t.total) * 100)}%</span>`)}
    <div class="mp-review-text"><strong>${done} of ${t.total} task groups reviewed</strong><span class="muted">${parts.length > 0 ? parts.join(" · ") : done === 0 ? `Start at ${D.waves[0]?.id ?? ""}, then open a ${D.words.noun}.` : "Nothing is waiting on you."}</span></div>
    <a class="btn sm" href="${hrefs.review()}">${attention > 0 ? "See what needs you" : "Open your review"}</a>
  </section>`;
}

// ---- level 0: the big picture
function pathStrip(D: MapData, o: Opts): Raw {
  if (D.path.length < 2) return html``;
  return html`<section class="mp-path" aria-labelledby="path-h"><h2 id="path-h">Longest path<span class="muted"> · in order, the way that sets the least time</span></h2>
    <ol class="mp-path-list">${join(D.path.map((s) => {
      const name = s.release ? s.release.name : s.wave.text.label;
      const tag = s.release ? s.release.label : s.wave.id;
      const href = hrefs.map({ level: 1, wave: s.wave.id }, q({ mine: o.mine, r: s.release?.label ?? null }));
      return html`<li data-w="${s.wave.hue}"><a href="${href}"><span class="mp-path-name">${name}</span><span class="mp-wtag">${tag}</span></a></li>`;
    }))}</ol></section>`;
}

function bigPicture(ctx: Ctx, D: MapData, o: Opts): View {
  const at: MapAt = { level: 0 };
  const sizeOf = (w: Wave): number => (o.mine ? w.owner : w.tasks.length);
  const max = Math.max(1, ...D.waves.map(sizeOf));
  const links = new Map<string, Map<string, number>>();
  for (const [k, n] of D.waveLinks) {
    const [from = "", to = ""] = k.split(">");
    const row = links.get(from) ?? new Map<string, number>();
    row.set(to, n);
    links.set(from, row);
  }
  const stops = D.waves.map((w, i) => {
    const n = sizeOf(w);
    const wt = waveTally(ctx, w);
    const needs = D.waveNeeds(w);
    const unlocks = D.waveUnlocks(w);
    return html`<li class="mp-stop ${o.mine && n === 0 ? "is-empty" : ""}" data-w="${w.hue}" data-node="${w.id}" data-zoom="${w.reviewId}" data-review-id="${w.reviewId}">
      <a class="mp-node mp-stop-link" href="${hrefs.map({ level: 1, wave: w.id }, q({ mine: o.mine }))}">
        <span class="mp-stop-top"><span aria-hidden="true">${ring(wt, 52, "", html`<span class="mp-ic">${icon(w.text.icon, 20)}</span>`)}</span></span>
        <span class="mp-stop-name">${w.text.label === w.id ? "" : waveTag(w)}<span class="mp-stop-label">${w.text.label}</span></span>
        <span class="mp-stop-verdict rv-slot" data-for="${w.reviewId}">${markPill(ctx.reviews, w.reviewId)}</span>
        <span class="mp-goal">${w.text.goal}</span>
        <span class="mp-size"><span class="mp-meter" aria-hidden="true"><i style="width:${Math.max(n > 0 ? 3 : 0, Math.round((n / max) * 100))}%"></i></span><span class="mp-n">${num(n)}<span class="mp-n-unit">${o.mine ? (n === 1 ? " task for you" : " tasks for you") : n === 1 ? " task" : " tasks"}</span></span>${o.mine ? html`<span class="mp-n-you" aria-hidden="true">${icon("person", 12)}</span>` : ""}${!o.mine && w.owner > 0 ? html`<span class="mp-you">${icon("person", 12)}${w.owner}<span class="visually-hidden"> yours</span></span>` : ""}</span>
        <span class="mp-rel-words"><span class="mp-rw"><b>Needs</b> ${chips(needs, "nothing")}</span><span class="mp-rw"><b>Unlocks</b> ${chips(unlocks, "nothing")}</span></span>
        <span class="visually-hidden">${tallyWords(wt, "task groups")}</span>
      </a>
      ${i === 0 ? html`<span class="mp-start">${icon("flag", 12)}Start here</span>` : ""}
    </li>`;
  });
  const g: Graph = {
    base: D.waves.slice(1).map((w, i): Edge => ({ from: D.waves[i]?.id ?? "", to: w.id, kind: "seq" })),
    links,
    layout: "flow",
    selected: null,
    note: () => html``,
  };
  const owner = D.waves.reduce((a, w) => a + w.owner, 0);
  return {
    title: "Map",
    body: html`<div class="mp mp-l0">${toolbar(D, at, o, [crumbBig(o, true)], null)}
      <div class="mp-page">
        <header class="mp-hero"><div><h1>${o.mine ? `Your ${owner} tasks, ${D.words.noun} by ${D.words.noun}` : `The roadmap in ${plural(D.waves.length, D.words.noun)}`}</h1><p>Start at <strong>${D.waves[0]?.id ?? ""}</strong>. Open a ${D.words.noun} to look inside.</p></div>
          <p class="mp-hero-links"><a class="btn" href="${hrefs.map(at, { tour: "1" })}">${icon("flag", 14)}Walk me through it</a><a class="btn-link" href="${hrefs.proposal()}">Read the full plan</a></p></header>
        ${reviewStrip(ctx)}
        <div class="mp-canvas mp-journey-wrap"><svg class="mp-edges" aria-hidden="true"></svg><ol class="mp-journey" aria-label="${D.words.Noun}s ${D.words.ordered}">${join(stops)}</ol></div>
        ${pathStrip(D, o)}
      </div></div>`,
    after: after(g, o),
    onReview: () => true,
    onKey: keys(document.body, ctx, null, null, hrefs.map(at, q({ mine: !o.mine }))),
    keep: (next) => sameStage(at, o, next),
  };
}

// ---- level 1: inside a wave
interface Tile {
  readonly id: string;
  readonly plan: string;
  readonly label: string;
  readonly line: string;
  readonly tasks: readonly Issue[];
  readonly href: string;
  readonly reviewId: string;
  readonly task: Issue | null;
}

const bandName = (c: number, count: number): string => (c === 0 ? "starts first" : c === count - 1 ? "last" : "");
/** "A, B +2" from names, at most two shown. */
const nameList = (names: readonly string[]): string => `${names.slice(0, 2).map(plain).join(", ")}${names.length > 2 ? ` +${names.length - 2}` : ""}`;
/** Code quotes only make sense where the text is styled. */
const plain = (s: string): string => s.replace(/`/g, "");

function waveView(ctx: Ctx, D: MapData, w: Wave, o: Opts): View {
  const at: MapAt = { level: 1, wave: w.id };
  const rel: Release | null = w.releases.length === 0 || o.r === "all" ? null : (w.releases.find((r) => r.label === o.r) ?? w.releases[0] ?? null);
  const tasks = w.tasks.filter((t) => (!rel || rel.taskIds.has(t.id)) && (!o.mine || isOwner(t)));
  const inView = new Set(tasks.map((t) => t.id));
  const asTasks = w.owner === w.tasks.length;
  const keep = keepOf(o);
  const tiles: Tile[] = asTasks
    ? tasks.map((t) => ({ id: t.id, plan: t.plan, label: labelOf(D, t), line: D.ownerNote.get(t.id) ?? "", tasks: [t], href: hrefs.map(at, q({ ...keep, t: t.id })), reviewId: t.id, task: t }))
    : w.slices
        .map((s: Slice): Tile => ({ id: s.id, plan: s.epic.plan, label: s.label, line: s.line, tasks: s.tasks.filter((t) => inView.has(t.id)), href: hrefs.map({ level: 2, wave: w.id, epic: s.id }, q(keep)), reviewId: s.reviewId, task: null }))
        .filter((tl) => tl.tasks.length > 0);
  const tileOf = new Map<string, string>();
  for (const tl of tiles) for (const t of tl.tasks) tileOf.set(t.id, tl.id);

  const depth = depths(tasks, D.needs);
  const maxD = Math.max(0, ...depth.values());
  const bandCount = Math.min(4, maxD + 1);
  const startOf = (tl: Tile): number => {
    const ds = tl.tasks.map((t) => depth.get(t.id) ?? 0).sort((a, b) => a - b);
    return ds[Math.floor((ds.length - 1) / 2)] ?? 0;
  };
  const rawBand = (tl: Tile): number => Math.min(bandCount - 1, Math.floor((startOf(tl) * bandCount) / (maxD + 1)));

  const links = new Map<string, Map<string, number>>();
  const incoming = new Map<string, Map<string, number>>();
  const external = new Map<string, Set<string>>();
  for (const t of tasks) {
    for (const b of D.needs(t)) {
      const from = tileOf.get(b.id);
      const to = tileOf.get(t.id);
      if (from && to && from !== to) {
        for (const [m, a, z] of [[links, from, to], [incoming, to, from]] as const) {
          const row = m.get(a) ?? new Map<string, number>();
          row.set(z, (row.get(z) ?? 0) + 1);
          m.set(a, row);
        }
      } else if (!from && to) {
        const bw = D.waveOf.get(b.id);
        if (bw && bw !== w) external.set(to, (external.get(to) ?? new Set<string>()).add(bw.id));
      }
    }
  }
  const route: string[] = [];
  const chain = longestChain(tasks, D.needs);
  for (const t of chain) {
    const id = tileOf.get(t.id);
    if (id && route[route.length - 1] !== id) route.push(id);
  }
  const onRoute = new Set(route.length > 1 ? route : []);
  const byTile = new Map(tiles.map((tl) => [tl.id, tl]));
  const label = (id: string): string => plain(byTile.get(id)?.label ?? id);

  // The areas (lanes): the one holding the start of the longest chain first, then by size. Open lanes until about BOX_CAP boxes.
  const laneSize = new Map<string, number>();
  for (const tl of tiles) laneSize.set(tl.plan, (laneSize.get(tl.plan) ?? 0) + 1);
  const firstPlan = byTile.get(route[0] ?? "")?.plan;
  const lanes = [...laneSize].sort((a, b) => (a[0] === firstPlan ? -1 : b[0] === firstPlan ? 1 : b[1] - a[1])).map(([plan]) => plan);
  const shownLanes: string[] = [];
  let boxes = 0;
  let stopped = false;
  for (const plan of lanes) {
    const n = laneSize.get(plan) ?? 0;
    const fits = shownLanes.length === 0 || boxes + n <= BOX_CAP;
    if (!fits) stopped = true;
    if (o.all || o.open.includes(plan) || (!stopped && fits)) {
      shownLanes.push(plan);
      boxes += n;
    }
  }
  const folded = lanes.filter((p) => !shownLanes.includes(p));
  const foldedBoxes = folded.reduce((a, p) => a + (laneSize.get(p) ?? 0), 0);
  const visible = tiles.filter((tl) => shownLanes.includes(tl.plan));
  const used = [...new Set(visible.map(rawBand))].sort((a, b) => a - b);
  const bandOf = (tl: Tile): number => used.indexOf(rawBand(tl));

  const tileHtml = (tl: Tile): Raw => {
    const you = tl.tasks.filter(isOwner).length;
    const need = [...(incoming.get(tl.id)?.keys() ?? [])].map(label);
    const ext = [...(external.get(tl.id) ?? [])];
    const unl = [...(links.get(tl.id)?.keys() ?? [])].map(label);
    const needText = need.length > 0 ? nameList([...need, ...ext]) : ext.length > 0 ? ext.join(", ") : "";
    const blocks = tl.task ? "" : html`<span class="mp-blocks" aria-hidden="true">${join(tl.tasks.slice(0, 60).map((t) => html`<i class="${isOwner(t) ? "y" : ""}"></i>`))}${tl.tasks.length > 60 ? html`<b>+${tl.tasks.length - 60}</b>` : ""}</span>`;
    return html`<div class="mp-tile ${onRoute.has(tl.id) ? "is-route" : ""} ${tl.task && tl.task.id === o.t ? "is-selected" : ""}" data-node="${tl.id}" data-zoom="${tl.id}" data-review-id="${tl.reviewId}">
      <a class="mp-node mp-tile-link" href="${tl.href}" ${tl.task ? html`data-t="${tl.task.id}"` : ""} ${tl.task && tl.task.id === o.t ? html`aria-current="true"` : ""}>
        <span class="mp-tile-label">${tl.task ? titleHtml(tl.label) : tl.label}</span>${blocks}
        <span class="mp-tile-n">${tl.task ? "1 task" : plural(tl.tasks.length, "task")}${you > 0 && !tl.task ? html` · <span class="mp-you">${icon("person", 12)}${you}<span class="visually-hidden"> yours</span></span>` : ""}${onRoute.has(tl.id) ? html` · <span class="mp-route-tag">longest path</span>` : ""}</span>
        <span class="mp-tile-rel"><span class="mp-rw"><b>Needs</b> ${needText || html`<span class="muted">nothing here</span>`}</span><span class="mp-rw"><b>Unlocks</b> ${unl.length > 0 ? nameList(unl) : html`<span class="muted">nothing here</span>`}</span></span>
        <span class="mp-tile-v rv-slot" data-for="${tl.reviewId}">${markPill(ctx.reviews, tl.reviewId)}</span>
      </a>
    </div>`;
  };
  const grid = join(used.map((_, c) => {
    const inBand = visible.filter((tl) => bandOf(tl) === c);
    const cells = shownLanes.flatMap((plan, r) => {
      const here = inBand.filter((tl) => tl.plan === plan);
      if (here.length === 0) return [];
      const p = D.productOf(plan);
      return [html`<div class="mp-cell" style="--r:${r + 1};--c:${c + 1}"><p class="mp-cell-lane">${icon(p.icon, 14)}${p.name}</p>${join(here.map(tileHtml))}</div>`];
    });
    const nm = bandName(c, used.length);
    return html`<h2 class="mp-band-h" style="--c:${c + 1}"><span>Step ${c + 1}</span>${nm ? ` · ${nm}` : ""}</h2>${join(cells)}`;
  }));
  const laneHeads = join(shownLanes.map((plan, r) => {
    const p = D.productOf(plan);
    return html`<div class="mp-lane-bg" style="--r:${r + 1}" aria-hidden="true"></div><p class="mp-lane-h" style="--r:${r + 1}" aria-hidden="true">${icon(p.icon, 16)}<span>${p.name}</span></p>`;
  }));
  const foldedList = folded.length > 0
    ? html`<section class="mp-folded" aria-labelledby="folded-h"><h2 id="folded-h">${plural(foldedBoxes, asTasks ? "more task" : "more task group")} in ${plural(folded.length, "other area")}</h2>
        <ul>${join(folded.map((plan) => {
          const p = D.productOf(plan);
          const mine = tiles.filter((tl) => tl.plan === plan).reduce((a, tl) => a + tl.tasks.filter(isOwner).length, 0);
          return html`<li><a class="mp-folded-row" href="${hrefs.map(at, q({ ...keep, open: [...o.open, plan] }))}">${icon(p.icon, 16)}<span class="mp-folded-name">${p.name}</span><span class="muted">${plural(laneSize.get(plan) ?? 0, asTasks ? "task" : "task group")}${mine > 0 ? `, ${mine} yours` : ""}</span><span class="mp-folded-act">Show${icon("chevron-down", 12)}</span></a></li>`;
        }))}</ul>
        <a class="btn" href="${hrefs.map(at, q({ ...keep, open: [], all: true }))}">Show ${foldedBoxes} more</a></section>`
    : o.all || o.open.length > 0
      ? html`<p class="mp-fewer"><a class="btn-link" href="${hrefs.map(at, q({ ...keep, open: [], all: false }))}">Show fewer</a></p>`
      : "";

  const sel = asTasks && o.t ? tasks.find((t) => t.id === o.t) : undefined;
  const g: Graph = {
    base: route.slice(1).map((id, i): Edge => ({ from: route[i] ?? "", to: id, kind: "route" })),
    links,
    layout: "cols",
    selected: sel?.id ?? null,
    note: (f, needs, unlocks) => {
      const tl = f ? byTile.get(f) : undefined;
      if (!tl) return html`Point at or focus a box to see where it sits. Its needs and unlocks are written on the box.`;
      return html`<strong>${tl.label}</strong>${tl.line ? html`: ${titleHtml(tl.line)}` : ""} <span class="mp-note-n">Needs ${needs.length > 0 ? needs.map(label).join(", ") : "nothing here"}. Unlocks ${unlocks.length > 0 ? unlocks.map(label).join(", ") : "nothing here"}.</span>`;
    },
  };

  const stones = w.releases.length > 0
    ? html`<nav class="mp-stones-wrap" aria-label="${w.id} releases"><ol class="mp-stones">${join(w.releases.map((r) => html`<li><a class="mp-stone" href="${hrefs.map(at, q({ mine: o.mine, r: r.label }))}" ${rel === r ? html`aria-current="true"` : ""}><span class="mp-stone-name">${r.name}</span><span class="mp-stone-tag">${r.label}</span><span class="mp-stone-n">${plural(r.taskIds.size, "task")}${r.ownerIds.length > 0 ? html` <span class="mp-you">+${r.ownerIds.length} from W0</span>` : ""}</span></a></li>`))}<li><a class="mp-stone mp-stone-all" href="${hrefs.map(at, q({ mine: o.mine, r: "all" }))}" ${rel ? "" : html`aria-current="true"`}><span class="mp-stone-name">All of ${w.id}</span><span class="mp-stone-n">${plural(w.tasks.length, "task")}</span></a></li></ol>
      ${rel ? html`<p class="mp-rel-goal"><strong>${rel.name} (${rel.label}):</strong> ${rel.goal}${rel.ownerIds.length > 0 ? ` It also needs ${plural(rel.ownerIds.length, "of your W0 decisions", "of your W0 decisions")}.` : ""}</p>` : ""}</nav>`
    : "";
  const chainStrip = route.length > 1
    ? html`<section class="mp-chain" aria-labelledby="chain-h"><h2 id="chain-h">Longest path here<span class="muted"> · ${plural(chain.length, "task")}, each waits for the one before</span></h2>
        <ol>${join([...new Set(route)].slice(0, 7).map((id) => html`<li><a href="${byTile.get(id)?.href ?? "#"}">${label(id)}</a></li>`))}${new Set(route).size > 7 ? html`<li class="muted">+${new Set(route).size - 7} more</li>` : ""}</ol></section>`
    : "";
  const needsW = D.waveNeeds(w);
  const youText = w.owner === w.tasks.length ? `All ${plural(w.owner, "task")} are yours.` : w.owner > 0 ? `${w.owner} of ${w.tasks.length} tasks ${w.owner === 1 ? "is" : "are"} yours.` : needsW.some((x) => x.n === 0) ? "No task here is yours. W0 holds what it needs from you." : "Nothing here is yours.";
  const summary = html`<dl class="mp-plain">
    ${w.text.gets ? html`<div><dt>You get</dt><dd>${w.text.gets}</dd></div>` : ""}
    <div><dt>It needs</dt><dd>${needsW.length > 0 ? html`${chips(needsW, "")} to finish first` : "Nothing. It can start first."}</dd></div>
    <div><dt>From you</dt><dd>${youText}</dd></div></dl>`;
  const empty = tiles.length === 0;
  const tally = waveTally(ctx, w);
  const bar = toolbar(D, at, o, [crumbBig(o, false), { href: null, label: `${waveText(w)}` }], w);
  const body = html`
    <div class="mp-page">
      <header class="mp-head" data-zoom-head>
        <span aria-hidden="true">${ring(tally, 64, "", html`<span class="mp-ic mp-ic-lg">${icon(w.text.icon, 24)}</span>`)}</span>
        <div class="mp-head-text"><p class="mp-kicker">${w.id}</p><h1>${w.text.label}</h1><p class="mp-goal">${w.text.goal}</p>
          <p class="mp-meta">${plural(tasks.length, o.mine ? "task for you" : "task", o.mine ? "tasks for you" : "tasks")}${asTasks ? "" : ` in ${plural(tiles.length, "task group")}`} · ${plural(laneSize.size, "area")} · <a href="${hrefs.proposal(`step-${w.n}`)}">Read the full text of ${w.id}</a></p></div>
      </header>
      <div class="mp-split"><aside class="mp-split-side" aria-label="Verdict and summary"><div class="mp-head-rv">${partActions(ctx, { id: w.reviewId, wave: w.id, name: w.id, scope: { ids: w.reviewIds, groups: w.slices.length, tasks: w.tasks.length }, progress: tallyWords(tally, "task groups") })}</div>
      ${summary}</aside><div class="mp-split-main">
      ${stones}
      ${chainStrip}
      ${empty
        ? html`<div class="mp-empty">${icon("person", 28)}<p><strong>Nothing for you here.</strong></p><p>${w.owner === 0 && D.waves[0] ? html`What ${w.id} needs from you is in <a href="${hrefs.map({ level: 1, wave: D.waves[0].id }, q({ mine: true }))}">${D.waves[0].id} ${D.waves[0].text.label}</a>.` : `Switch off Your tasks to see the whole ${D.words.noun}.`}</p></div>`
        : html`<div class="mp-canvas mp-grid-wrap"><svg class="mp-edges" aria-hidden="true"></svg><div class="mp-grid" style="--bands:${used.length}">${laneHeads}${grid}</div></div><p class="mp-note"></p>${foldedList}`}
      </div></div>
    </div>`;
  const closeHref = hrefs.map(at, q(keep));
  return {
    title: `${waveText(w)} · Map`,
    body: html`<div class="mp mp-l1" data-w="${w.hue}">${frame(bar, body, sel ? card(ctx, D, sel, closeHref) : html``)}</div>`,
    after: after(g, o),
    onReview: () => true,
    onKey: keys(document.body, ctx, sel ? closeHref : null, hrefs.map({ level: 0 }, q({ mine: o.mine })), hrefs.map(at, q({ ...keep, mine: !o.mine }))),
    keep: (next) => sameStage(at, o, next),
  };
}

// ---- level 2: inside a task group
function epicView(ctx: Ctx, D: MapData, w: Wave, s: Slice, o: Opts): View {
  const at: MapAt = { level: 2, wave: w.id, epic: s.id };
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
  const keep = keepOf(o);
  const sel = o.t && inside.has(o.t) ? tasks.find((t) => t.id === o.t) : undefined;
  const relOf = (t: Issue): string => w.releases.find((r) => r.taskIds.has(t.id))?.label ?? "";
  const chip = (t: Issue): Raw => {
    const off = rel !== null && !rel.taskIds.has(t.id);
    const need = D.needs(t);
    const near = need.filter((b) => inside.has(b.id)).map((b) => labelOf(D, b));
    const far = need.length - near.length;
    return html`<li><a class="mp-node mp-chip ${isOwner(t) ? "is-you" : ""} ${off ? "is-off" : ""} ${t === sel ? "is-selected" : ""}" href="${hrefs.map(at, q({ ...keep, t: t.id }))}" data-node="${t.id}" data-t="${t.id}" data-review-id="${t.id}" title="${refOf(t)}" ${t === sel ? html`aria-current="true"` : ""}>
      <span class="mp-chip-top">${relOf(t) ? html`<span class="mp-rel">${relOf(t)}</span>` : ""}${isOwner(t) ? html`<span class="mp-you">${icon("person", 12)}Yours</span>` : ""}<span class="rv-slot" data-for="${t.id}">${markPill(ctx.reviews, t.id)}</span></span>
      <span class="mp-chip-t">${titleHtml(labelOf(D, t))}</span>
      <span class="mp-chip-rel"><b>Needs</b> ${near.length > 0 || far > 0 ? `${nameList(near)}${far > 0 ? `${near.length > 0 ? " · " : ""}${far} in other groups` : ""}` : "nothing, starts first"}</span></a></li>`;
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
  const groupLinks = (list2: readonly Slice[], none: string): Raw => (list2.length > 0 ? join(list2.slice(0, 4).map((x) => html`<a href="${hrefs.map({ level: 2, wave: w.id, epic: x.id }, q(keep))}">${x.label}</a>`), ", ") : html`<span class="muted">${none}</span>`);
  const needG = groups(D.needs);
  const unlG = groups(D.unlocks);
  const you = tasks.filter(isOwner).length;
  const bar = toolbar(D, at, o, [crumbBig(o, false), { href: hrefs.map({ level: 1, wave: w.id }, q(keep)), label: `${waveText(w)}` }, { href: null, label: s.label }], w);
  const marked = ctx.reviews.tally(s.tasks.map((t) => t.id));
  const body = html`
    <div class="mp-page">
      <header class="mp-head" data-zoom-head>
        <span class="mp-ic mp-ic-lg" aria-hidden="true">${icon(p.icon, 28)}</span>
        <div class="mp-head-text"><p class="mp-kicker">${w.id} · ${p.name}</p><h1>${s.label}</h1>${s.line ? html`<p class="mp-goal">${titleHtml(s.line)}</p>` : ""}
          <p class="mp-meta">${plural(tasks.length, "task")} in ${w.id} · ${plural(steps.length, "step")}${you > 0 ? html` · <span class="mp-you">${icon("person", 12)}${you} yours</span>` : ""}${marked.total - marked.left > 0 ? ` · ${marked.approved + marked.change + marked.question} of ${marked.total} tasks have their own mark` : ""}${rel ? ` · dotted tasks are not in ${rel.name}` : ""}</p>
          <p class="mp-epic-rel"><span><b>Needs</b> ${groupLinks(needG, "nothing in other task groups")}</span><span><b>Unlocks</b> ${groupLinks(unlG, "nothing in other task groups")}</span></p></div>
      </header>
      <div class="mp-split"><aside class="mp-split-side" aria-label="Your verdict"><div class="mp-head-rv">${reviewActions(ctx, s.reviewId, s.label)}</div></aside><div class="mp-split-main">
      ${tasks.length === 0 ? html`<div class="mp-empty">${icon("person", 28)}<p><strong>Nothing for you in this task group.</strong></p></div>` : html`<div class="mp-canvas mp-steps-wrap"><svg class="mp-edges" aria-hidden="true"></svg>${list}</div><p class="mp-note"></p>`}
      </div></div>
    </div>`;
  const closeHref = hrefs.map(at, q(keep));
  return {
    title: `${s.label} · ${w.id} · Map`,
    body: html`<div class="mp mp-l2" data-w="${w.hue}">${frame(bar, body, sel ? card(ctx, D, sel, closeHref) : html``)}</div>`,
    after: after(g, o),
    onReview: () => true,
    onKey: keys(document.body, ctx, sel ? closeHref : null, hrefs.map({ level: 1, wave: w.id }, q(keep)), hrefs.map(at, q({ ...keep, mine: !o.mine }))),
    keep: (next) => sameStage(at, o, next),
  };
}

function lost(what: string): View {
  return { title: "Not on the map", body: html`<div class="container page-body"><div class="blankslate big">${icon("map", 40)}<h1>Not on the map</h1><p>There is no ${what} here.</p><p><a class="btn btn-primary" href="${hrefs.map({ level: 0 })}">Back to the big picture</a></p></div></div>` };
}

export function mapView(ctx: Ctx, at: MapAt, params: URLSearchParams): View {
  const D = mapData(ctx);
  const o = optsOf(params);
  if (at.level === 0) return bigPicture(ctx, D, o);
  const w = D.waves.find((x) => x.id === at.wave);
  if (!w) return lost(`wave ${at.wave}`);
  if (at.level === 1) return waveView(ctx, D, w, o);
  const s = w.slices.find((x) => x.id === at.epic);
  return s ? epicView(ctx, D, w, s, o) : lost(`task group ${at.epic} in ${w.id}`);
}

/** The element that grows into the next view, and the one it becomes, for a one-level zoom. */
export function mapZoom(prev: Route, next: Route): { readonly from: string; readonly to: string } | null {
  if (prev.kind !== "map" || next.kind !== "map") return null;
  const key = (at: MapAt): string => (at.level === 1 ? `wave/${at.wave}` : at.level === 2 ? at.epic : "");
  const sel = (at: MapAt): string => `[data-zoom="${CSS.escape(key(at))}"]`;
  if (next.at.level === prev.at.level + 1) return { from: sel(next.at), to: "[data-zoom-head]" };
  if (prev.at.level === next.at.level + 1) return { from: "[data-zoom-head]", to: sel(prev.at) };
  return null;
}

/** Actions with data-act="m-…". */
export function mapAction(act: string, el: HTMLElement): void {
  if (act === "m-go" && el.dataset["href"]) location.hash = el.dataset["href"];
}
