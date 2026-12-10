import type { Ctx, View } from "./ctx";
import { issueFor, issueUrl } from "./applied";
import { html, join, plural, raw, type Raw } from "./html";
import { icon } from "./icons";
import { milestoneStats } from "./issues";
import { mapData, stepText } from "./mapdata";
import { renderComment } from "./md";
import type { Issue } from "./model";
import { changesBlock, replyBlock } from "./changes-ui";
import { commentBox, verbOf, verdictLine } from "./review-ui";
import { hrefs } from "./router";
import { walkOf } from "./places";
import type { ReviewStatus } from "./schema";
import { issueText } from "./sections";
import { avatar, blockedPill, kindIcon, labelPill, markPill, person, reviewBar, subPill, titleHtml, typeBadge } from "./ui";

const when = (t: number): string => new Date(t).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" });

function miniRow(ctx: Ctx, i: Issue, from: Issue, o: { tag?: boolean; list?: string | null } = {}): Raw {
  const cross = i.repoFull !== from.repoFull;
  const orgTag = i.org !== from.org ? html`<span class="pill-outline warn" title="Different organization">cross-org</span>` : cross && o.tag ? html`<span class="pill-outline" title="Different repository">cross-repo</span>` : "";
  return html`<li class="row mini" data-issue="${i.id}">
    <span class="row-ico">${kindIcon(i.kind)}</span>
    <div class="row-main"><div class="row-title"><a class="row-link" href="${hrefs.issue(i, { in: o.list ?? null })}">${titleHtml(i.title)}</a></div>
      <div class="row-meta"><span>${i.repoFull}</span>${orgTag}<span class="dot">·</span><span class="key">${i.key}</span></div></div>
    <div class="row-side">${blockedPill(i)}<span class="rv-slot" data-for="${i.id}">${markPill(ctx.reviews, i.id)}</span>${subPill(i)}${avatar(i.agent, 20)}</div></li>`;
}

function fieldRows(i: Issue): Raw {
  const val = (v: string | null): Raw => (v === null ? html`<span class="muted" title="No value in the plan">—</span>` : html`${v}`);
  const rows: [string, Raw][] = [
    ["Agent", i.agent === null ? val(null) : person(i.agent, 16)],
    ["Model", val(i.model)],
    ["Effort", val(i.effort)],
    ["Review agent", i.reviewAgent === null ? val(null) : person(i.reviewAgent, 16)],
    ["Review model", val(i.reviewModel)],
    ["Review effort", val(i.reviewEffort)],
  ];
  return html`<dl class="fields">${rows.map(([k, v]) => html`<dt>${k}</dt><dd>${v}</dd>`)}</dl>`;
}

function reviewTimeline(ctx: Ctx, i: Issue): Raw {
  const m = ctx.reviews.get(i.id);
  if (!m) return raw("");
  const r = { status: m.kind === "saved" ? m.mark.status : m.status, updatedAt: m.kind === "saved" ? when(m.mark.updatedAt) : "just now", comment: ctx.reviews.comment(i.id) };
  const verb: Record<ReviewStatus, string> = { approved: "approved this issue", change: "asked for a change", question: "asked a question" };
  const ic = { approved: "check", change: "comment-edit", question: "question" } as const;
  return html`<div class="tl-event"><span class="tl-badge rv-${r.status}">${icon(ic[r.status], 14)}</span><span>${avatar("Owner", 20)} <strong>Owner</strong> ${verb[r.status]}</span><span class="muted">${r.updatedAt}</span></div>
    <div class="comment-box review-comment"><div class="comment-head">${avatar("Owner", 24)}<strong>Owner</strong>${markPill(ctx.reviews, i.id)}<span class="muted">reviewed ${r.updatedAt}</span><a class="btn-link sm" href="#rc-${i.id}" data-focus="rc-${i.id}">${icon("pencil", 14)}Edit</a></div>
    <div class="comment-body markdown" dir="auto">${r.comment.trim() ? renderComment(r.comment) : html`<p class="muted">No comment.</p>`}</div></div>
    ${m.kind === "saved" ? replyBlock(m.mark.reply, m.mark.status) : ""}`;
}

/** The diff of an out-of-date mark opens by itself on its issue page: the owner came here to see it. */
const openAuto = (root: ParentNode): void => {
  for (const b of root.querySelectorAll<HTMLElement>('.chg[data-auto] [data-act="r-changes"]')) if (b.getAttribute("aria-expanded") !== "true") b.click();
};

/** The review box: the same verdict buttons and comment box as everywhere, with a Write and Preview toggle. */
function reviewBox(ctx: Ctx, i: Issue): Raw {
  const off = ctx.reviews.online ? "" : "disabled";
  const btn = (s: ReviewStatus, key: string, ic: "check" | "comment-edit" | "question"): Raw =>
    html`<button type="button" class="btn v-${s}" data-act="r-verdict" data-id="${i.id}" data-status="${s}" data-what="${i.title}" data-key="${i.id}|${s}" aria-pressed="${ctx.reviews.shownStatus(i.id) === s ? "true" : "false"}" ${raw(off)}>${icon(ic, 14)}${verbOf(ctx, i.id, s)}<kbd class="key-hint">${key}</kbd></button>`;
  return html`<section class="box side-box review-box" aria-labelledby="review-h" data-review-for="${i.id}">
    <h3 id="review-h">Review</h3>
    <div class="rv-state" data-for="${i.id}" aria-live="polite">${verdictLine(ctx, i.id)}</div>
    <div class="verdicts" role="group" aria-label="Review verdict">${btn("approved", "a", "check")}${btn("change", "r", "comment-edit")}${btn("question", "q", "question")}</div>
    ${commentBox(ctx, "mark", i.id, { label: "Review comment", preview: true })}
  </section>`;
}

/** The GitHub issue this draft became, from the apply result; before apply, a line that says nothing exists yet. */
function githubLine(ctx: Ctx, i: Issue): Raw {
  const made = issueFor(ctx.applied, i);
  if (!made) return html`<span class="muted sm">${icon("clock", 14)} Not created yet. Once applied, the issue's number appears here.</span>`;
  return html`<a href="${issueUrl(made)}" rel="noopener noreferrer" target="_blank">${icon("issue-open", 14)}${made.repo}#${made.number}</a>`;
}

export function issueView(ctx: Ctx, i: Issue, params = new URLSearchParams()): View {
  const repo = ctx.model.repos.get(i.repoFull);
  if (!repo) throw new Error(`Unknown repo ${i.repoFull}`);
  const ms = ctx.model.milestoneOf(i);
  const msStats = milestoneStats(ctx, ms);
  // Prev and Next walk the list the owner came from, not the repository's numbering, and replace this page in the history.
  const walk = walkOf(ctx, i, params);
  const at = walk.issues.indexOf(i);
  const prev = walk.issues[at - 1];
  const next = walk.issues[at + 1];
  const to = (x: Issue): string => hrefs.issue(x, { in: walk.param });
  const crumb = i.parent
    ? html`<span class="crumb-parent">Sub-issue of ${kindIcon(i.parent.kind, 14)}<a href="${hrefs.issue(i.parent)}">${titleHtml(i.parent.title)}</a><span class="muted">${i.parent.repoFull} · ${i.parent.key}</span></span>`
    : html`<span class="crumb-parent muted">Top-level ${i.kind.toLowerCase()} · no parent</span>`;
  const subs = i.children.length
    ? html`<section class="box" id="sub-issues" aria-labelledby="sub-h"><div class="box-head"><h2 id="sub-h">${icon("sub", 16)}Sub-issues</h2><span class="counter">${i.children.length}</span></div>
        <ul class="rows">${join(i.children.map((c) => miniRow(ctx, c, i, { list: walk.param })))}</ul></section>`
    : "";
  const rel = (title: string, list: readonly Issue[], id: string): Raw =>
    html`<section class="box" id="${id}" aria-label="${title}"><div class="box-head"><h2>${icon(id === "blocked-by" ? "blocked" : "link", 16)}${title}</h2><span class="counter">${list.length}</span></div>${list.length ? html`<ul class="rows">${join(list.map((b) => miniRow(ctx, b, i, { tag: true, list: walk.param })))}</ul>` : html`<p class="empty muted">No issues.</p>`}</section>`;
  const relations = i.blockedBy.length + i.blocking.length > 0 ? html`<div class="relationships" id="relationships">${rel("Blocked by", i.blockedBy, "blocked-by")}${rel("Blocking", i.blocking, "blocking")}</div>` : "";
  const nav = html`<span class="pn">${prev ? html`<a class="btn sm" href="${to(prev)}" data-replace title="Previous issue in ${walk.name} (k)" aria-label="Previous issue">${icon("chevron-right", 14, "flip")}</a>` : ""}${next ? html`<a class="btn sm" href="${to(next)}" data-replace title="Next issue in ${walk.name} (j)" aria-label="Next issue">${icon("chevron-right", 14)}</a>` : ""}</span>`;
  const span = mapData(ctx).span(i);
  const side = html`
    ${reviewBox(ctx, i)}
    <section class="side-box"><h3>Build plan</h3>${fieldRows(i)}</section>
    <section class="side-box"><h3>Labels</h3><div class="labels">${i.labels.map((l) => labelPill(l))}</div></section>
    <section class="side-box"><h3>Type</h3>${typeBadge(i.kind)}</section>
    <section class="side-box" data-github><h3>On GitHub</h3>${githubLine(ctx, i)}</section>
    <section class="side-box"><h3>Milestone</h3><a class="ms-link" href="${hrefs.milestone(ms)}">${icon("milestone", 14)}${ms.title}</a><div class="muted sm">${plural(ms.issues.length, "issue")} in this milestone</div><div class="ms-nums muted sm">${reviewBar(msStats.approved, msStats.change, msStats.question, msStats.total, "Review progress")}<span>${msStats.approved + msStats.change + msStats.question}/${msStats.total} reviewed</span></div></section>
    <section class="side-box"><h3>Relationships</h3><ul class="rel-list"><li>${icon("blocked", 14)}<a href="#blocked-by" data-scroll="blocked-by">Blocked by</a><span class="counter">${i.blockedBy.length}</span></li><li>${icon("link", 14)}<a href="#blocking" data-scroll="blocking">Blocking</a><span class="counter">${i.blocking.length}</span></li>${span ? html`<li>${icon("roadmap", 14)}<a href="${hrefs.plan(i.kind === "Task" ? { sel: `t:${i.id}` } : {})}">${stepText(span)} on the plan chart</a><span class="muted sm">${span[0] === 1 ? "can start first" : "after its blockers"}</span></li>` : ""}</ul></section>`;
  return {
    title: `${i.title} · ${i.repoFull}`,
    body: html`<div class="container page-body issue-page">
      <nav class="crumbs" aria-label="Breadcrumb"><a href="${hrefs.milestones}">Milestones</a><span class="sep">/</span><a href="${hrefs.milestone(ms)}">${i.repoFull}</a></nav>
      <header class="issue-head"><h1 class="issue-title"><span class="t">${titleHtml(i.title)}</span> <span class="num">${i.key}</span></h1>${nav}</header>
      <div class="issue-sub">${typeBadge(i.kind)}${crumb}<span class="muted key-line">plan key <code>${i.id}</code></span></div>
      <div class="issue-layout">
        <div class="issue-main">
          <div id="issue-changes">${changesBlock(ctx, i.id, { open: true })}</div>
          <div class="comment-box"><div class="comment-head">${avatar("Agent", 24)}<strong>Agent</strong><span class="muted">planned this issue from ${i.plan}</span></div><div class="comment-body markdown" data-text-for="${i.id}">${issueText(i.id)}</div></div>
          ${subs}${relations}
          <div id="review-timeline" class="timeline">${reviewTimeline(ctx, i)}</div>
        </div>
        <aside class="issue-side" aria-label="Issue details">${side}</aside>
      </div></div>`,
    after: (root) => openAuto(root),
    onReview: (id) => {
      if (id !== null && id !== i.id) return false;
      const tl = document.querySelector("#review-timeline");
      if (tl) tl.innerHTML = reviewTimeline(ctx, i).value;
      // What changed since the approval is the first thing on the page of an out-of-date issue, above its text.
      const chg = document.querySelector("#issue-changes");
      if (chg && (chg.querySelector(".chg") !== null) !== ctx.reviews.isStale(i.id)) {
        chg.innerHTML = changesBlock(ctx, i.id, { open: true }).value;
        openAuto(chg);
      }
      return false;
    },
  };
}
