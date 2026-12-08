import type { Ctx, View } from "./ctx";
import { html, join, plural, type Raw, num } from "./html";
import { icon } from "./icons";
import { labelOf, taskHref, waveName } from "./map";
import { mapData, overallTally, reviewTally, waveTally, type MapData, type Slice, type Wave, waveText } from "./mapdata";
import { advanced } from "./mode";
import { partOf, storyOf } from "./story";
import { renderMarkdown } from "./md";
import { hrefs, withParams } from "./router";
import { OUTDATED_TEXT, STATUS_LABEL, type Tally } from "./reviews";
import { avatar, blankslate, markPill, ring, tallyWords } from "./ui";

// Your review, by wave and task group. One count: task groups reviewed. Everything you asked to change sits first.

/** Where a mark lives: a name, a kind in words, a place on the map. */
interface Place {
  readonly id: string;
  readonly name: string;
  readonly kind: "part" | "wave" | "task group" | "task" | "issue";
  readonly href: string;
  readonly wave: Wave | null;
}

function placeOf(ctx: Ctx, D: MapData, id: string): Place | null {
  const w = D.waves.find((x) => x.reviewId === id);
  if (w) return advanced() ? { id, name: `${waveText(w)}`, kind: "wave", href: hrefs.map({ level: 1, wave: w.id }), wave: w } : { id, name: partOf(storyOf(ctx), w).name, kind: "part", href: hrefs.outcome(w.id), wave: w };
  for (const home of D.waves) {
    const slice = home.slices.find((x) => x.reviewId === id);
    if (slice) return { id, name: slice.label, kind: "task group", href: hrefs.map({ level: 2, wave: home.id, epic: slice.id }), wave: home };
  }
  const issue = ctx.model.byId.get(id);
  if (!issue) return null;
  if (issue.kind === "Task") {
    const tw = D.waveOf.get(id);
    return { id, name: labelOf(D, issue), kind: "task", href: tw ? taskHref(D, issue) : hrefs.issue(issue), wave: tw ?? null };
  }
  return { id, name: issue.title.replace(/`/g, ""), kind: "issue", href: hrefs.issue(issue), wave: null };
}

const ORDER = { change: 0, question: 1, stale: 2 } as const;

function markRow(ctx: Ctx, p: Place): Raw {
  const m = ctx.reviews.get(p.id);
  if (!m) return html``;
  const text = m.comment.trim();
  return html`<li class="rv-row" ${p.wave ? html`data-w="${p.wave.hue}"` : ""}>
    <div class="rv-row-head">${p.wave && advanced() && p.wave.id !== p.name ? html`<span class="mp-wtag">${p.wave.id}</span>` : ""}<a class="row-link" href="${p.href}">${p.name}</a><span class="muted sm">${p.kind}</span>${markPill(ctx.reviews, p.id)}</div>
    ${m.outdated ? html`<p class="rv-stale-note">${OUTDATED_TEXT}. You said: ${STATUS_LABEL[m.status]}.</p>` : ""}
    ${text ? html`<div class="comment-box slim"><div class="comment-head">${avatar("Owner", 20)}<strong>You</strong></div><div class="comment-body markdown">${renderMarkdown(m.comment)}</div></div>` : ""}
    <div class="rv-row-act"><a class="btn sm" href="${p.href}">${icon(p.kind === "part" ? "arrow-right" : "map", 14)}${p.kind === "part" ? "Open" : "Open on the map"}</a>${m.outdated ? html`<button type="button" class="btn sm" data-act="r-confirm" data-id="${p.id}">${icon("check", 14)}Still true: ${STATUS_LABEL[m.status]}</button>` : ""}</div></li>`;
}

/** The marks that need you: a change asked, a question, or a mark whose text changed since. */
function attention(ctx: Ctx, D: MapData): Raw {
  const items = ctx.reviews.marked().flatMap(([id, m]) => {
    const p = placeOf(ctx, D, id);
    if (!p) return [];
    const kind: keyof typeof ORDER | null = m.outdated ? "stale" : m.status === "approved" ? null : m.status;
    return kind ? [{ p, kind }] : [];
  });
  items.sort((a, b) => ORDER[a.kind] - ORDER[b.kind] || (a.p.wave?.n ?? 99) - (b.p.wave?.n ?? 99) || a.p.name.localeCompare(b.p.name));
  if (items.length === 0) return html`<section class="rv-sec" aria-labelledby="att-h"><h2 id="att-h">What you asked</h2><p class="muted">No change asked, no question, nothing out of date.</p></section>`;
  return html`<section class="rv-sec" aria-labelledby="att-h"><h2 id="att-h">What you asked <span class="counter">${items.length}</span></h2>
    <p class="muted sm">Your change requests and questions, and verdicts whose part has changed since.</p>
    <ul class="rv-list">${join(items.map((x) => markRow(ctx, x.p)))}</ul></section>`;
}

function groupRow(ctx: Ctx, w: Wave, s: Slice): Raw {
  const m = ctx.reviews.get(s.reviewId);
  const tasks = ctx.reviews.tally(s.tasks.map((t) => t.id));
  const own = tasks.total - tasks.left;
  return html`<li class="rv-grp"><a class="row-link" href="${hrefs.map({ level: 2, wave: w.id, epic: s.id })}">${s.label}</a>${m ? markPill(ctx.reviews, s.reviewId) : html`<span class="muted sm">${notReviewed(ctx)}</span>`}${own > 0 ? html`<span class="muted sm">${own} of ${plural(tasks.total, "task")} marked</span>` : ""}${m && m.comment.trim() ? html`<span class="muted sm" title="${m.comment}">has a comment</span>` : ""}</li>`;
}

function waveRow(ctx: Ctx, w: Wave, open: boolean): Raw {
  const t = waveTally(ctx, w);
  return html`<li class="rv-wave" data-w="${w.hue}"><div class="rv-wave-head"><span aria-hidden="true">${ring(t, 40, "", html`<span class="mp-ic" style="width:26px;height:26px">${icon(w.text.icon, 14)}</span>`)}</span>
      <div class="rv-wave-text"><a class="row-link" href="${hrefs.map({ level: 1, wave: w.id })}">${waveName(w)}</a><span class="muted sm">${tallyWords(t, "task groups")}</span></div>
      <span class="rv-wave-v">${markPill(ctx.reviews, w.reviewId)}</span>
      <a class="btn sm" href="${open ? withParams("#/review", {}) : withParams("#/review", { wave: w.id })}" aria-expanded="${open ? "true" : "false"}">${open ? "Hide" : "Show"} task groups</a></div>
    ${open ? html`<ul class="rv-grps">${join(w.slices.map((s) => groupRow(ctx, w, s)))}</ul>` : ""}</li>`;
}

/** Never "Not reviewed" when the marks did not load: that would read as lost reviews. */
const notReviewed = (ctx: Ctx): string => (ctx.reviews.load.kind === "ready" ? "Not reviewed" : "Unknown");

/** The first task group, in wave order, with no mark or an out-of-date one. */
function nextUp(ctx: Ctx, D: MapData): { w: Wave; s: Slice } | null {
  for (const w of D.waves) for (const s of w.slices) if (ctx.reviews.status(s.reviewId) === null) return { w, s };
  return null;
}

function otherMarks(ctx: Ctx, D: MapData): Raw {
  const items = ctx.reviews.marked().flatMap(([id]) => {
    const p = placeOf(ctx, D, id);
    return p && p.kind === "issue" ? [p] : [];
  });
  if (items.length === 0) return html``;
  return html`<section class="rv-sec" aria-labelledby="oth-h"><h2 id="oth-h">Other issues you marked <span class="counter">${items.length}</span></h2><ul class="rv-list">${join(items.map((p) => markRow(ctx, p)))}</ul></section>`;
}

const stat = (n: number, label: string, cls: string): Raw => html`<div class="stat ${cls}"><span class="stat-n">${num(n)}</span><span>${label}</span></div>`;

/** Simple mode: the parts of the plan, each with its verdict, and what needs you. */
function simpleReview(ctx: Ctx): View {
  const D = mapData(ctx);
  const story = storyOf(ctx);
  const { tally: t } = reviewTally(ctx, false);
  const done = t.approved + t.change + t.question;
  const next = D.waves.find((w) => ctx.reviews.status(w.reviewId) === null);
  const row = (w: Wave): Raw => html`<li class="rv-part" data-w="${w.hue}"><a class="rv-part-link" href="${hrefs.outcome(w.id)}"><span class="mp-ic rv-part-ic" aria-hidden="true">${icon(w.text.icon, 16)}</span>
      <span class="rv-wave-text"><span class="row-link">${partOf(story, w).name}</span><span class="muted sm">${partOf(story, w).line}</span></span>
      <span class="rv-wave-v">${ctx.reviews.get(w.reviewId) ? markPill(ctx.reviews, w.reviewId) : html`<span class="muted sm">${notReviewed(ctx)}</span>`}</span></a></li>`;
  return {
    title: "Your review",
    body: html`<div class="container page-body rv-page"><h1 class="page-h">Your review</h1>
      <p class="muted">Give each part of the plan a verdict: Approve, Ask for change, or Ask a question. Switch to Advanced to review every task group.</p>
      ${ctx.reviews.load.kind === "failed" ? html`<p class="sv bad rv-load">Your earlier verdicts could not be loaded. They are not lost; the page tries again by itself.</p>` : ""}
      <div class="rv-split"><aside class="rv-split-side" aria-label="Your progress"><section class="rv-top"><span aria-hidden="true">${ring(t, 88, "", html`<span class="rv-pct">${t.total === 0 ? 0 : Math.round((done / t.total) * 100)}%</span>`)}</span>
        <div class="rv-top-text"><p class="rv-big"><strong>${done}</strong> of ${plural(t.total, "part")} reviewed</p><p class="muted">${t.left === 0 ? "Every part has your verdict." : `${plural(t.left, "part")} left.`}</p>
          ${next ? html`<p><a class="btn btn-primary" href="${hrefs.outcome(next.id)}">${icon("arrow-right", 14)}Next: ${partOf(story, next).name}</a></p>` : ""}</div></section>
      ${attention(ctx, D)}
      </aside><div class="rv-split-main"><section class="rv-sec" aria-labelledby="by-h"><h2 id="by-h">The parts of the plan</h2><ul class="rv-parts">${join(D.waves.map(row))}</ul></section></div></div></div>`,
    onReview: () => true,
  };
}

export function reviewView(ctx: Ctx, params: URLSearchParams): View {
  if (!advanced()) return simpleReview(ctx);
  const D = mapData(ctx);
  const t: Tally = overallTally(ctx);
  const done = t.approved + t.change + t.question;
  const first = D.waves.find((w) => waveTally(ctx, w).left > 0) ?? D.waves[0];
  const open = params.get("wave") ?? first?.id ?? "";
  const next = nextUp(ctx, D);
  const body = t.total === 0
    ? blankslate("Nothing to review", "This plan has no task groups.", "check")
    : html`${ctx.reviews.load.kind === "failed" ? html`<p class="sv bad rv-load">Your earlier verdicts could not be loaded. They are not lost; the page tries again by itself.</p>` : ""}<div class="rv-split"><aside class="rv-split-side" aria-label="Your progress"><section class="rv-top"><span aria-hidden="true">${ring(t, 88, "", html`<span class="rv-pct">${Math.round((done / t.total) * 100)}%</span>`)}</span>
        <div class="rv-top-text"><p class="rv-big"><strong>${done}</strong> of ${t.total} task groups reviewed</p><p class="muted">${t.left === 0 ? "Every task group has your mark." : `${plural(t.left, "task group")} left.`}</p>
          ${next ? html`<p><a class="btn btn-primary" href="${hrefs.map({ level: 2, wave: next.w.id, epic: next.s.id })}">${icon("arrow-right", 14)}Next: ${next.s.label}</a></p>` : ""}</div></section>
      <div class="stats" aria-label="Your marks">${stat(t.approved, STATUS_LABEL.approved, "approved")}${stat(t.change, STATUS_LABEL.change, "change")}${stat(t.question, STATUS_LABEL.question, "question")}${stat(t.stale, "Out of date", "stale")}${stat(t.total - done - t.stale, "Not reviewed", "none")}</div>
      ${attention(ctx, D)}
      </aside><div class="rv-split-main"><section class="rv-sec" aria-labelledby="by-h"><h2 id="by-h">By ${D.words.noun}</h2><ul class="rv-waves">${join(D.waves.map((w) => waveRow(ctx, w, w.id === open)))}</ul></section>
      ${otherMarks(ctx, D)}</div></div>`;
  return {
    title: "Your review",
    body: html`<div class="container page-body rv-page"><h1 class="page-h">Your review</h1>
      <p class="muted">Review on the <a href="${hrefs.map({ level: 0 })}">map</a>. This page keeps the count, what you asked to change and what is left. The <a href="${hrefs.proposal()}">full plan</a> is there for reference.</p>
      ${body}</div>`,
    onReview: () => true,
  };
}
