import { repoHeader } from "./chrome";
import type { Ctx, View } from "./ctx";
import { html, join, plural, raw, type Raw } from "./html";
import { icon } from "./icons";
import { milestoneStats } from "./issues";
import { mapData, stepText } from "./mapdata";
import { renderMarkdown } from "./md";
import type { Issue, Project } from "./model";
import { STATUS } from "./model";
import { commentBox, verdictLine } from "./review-ui";
import { hrefs } from "./router";
import type { ReviewStatus } from "./schema";
import { STATUS_VERB } from "./reviews";
import { issueText } from "./sections";
import { avatar, blockedPill, kindIcon, labelPill, markPill, person, progressBar, reviewBar, subPill, titleHtml, typeBadge } from "./ui";

const when = (t: number): string => new Date(t).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" });

function miniRow(ctx: Ctx, i: Issue, from: Issue, o: { tag?: boolean } = {}): Raw {
  const cross = i.repoFull !== from.repoFull;
  const orgTag = i.org !== from.org ? html`<span class="pill-outline warn" title="Different organization">cross-org</span>` : cross && o.tag ? html`<span class="pill-outline" title="Different repository">cross-repo</span>` : "";
  return html`<li class="row mini" data-issue="${i.id}">
    <span class="row-ico">${kindIcon(i.kind)}</span>
    <div class="row-main"><div class="row-title"><a class="row-link" href="${hrefs.issue(i)}">${titleHtml(i.title)}</a></div>
      <div class="row-meta"><span>${i.repoFull}#${i.number}</span>${orgTag}<span class="dot">·</span><span class="key">${i.key}</span></div></div>
    <div class="row-side">${blockedPill(i)}<span class="rv-slot" data-for="${i.id}">${markPill(ctx.reviews, i.id)}</span>${subPill(i)}${avatar(i.agent, 20)}</div></li>`;
}

function fieldRows(i: Issue): Raw {
  const val = (v: string | null): Raw => (v === null ? html`<span class="muted" title="No value in the plan">—</span>` : html`${v}`);
  const rows: [string, Raw][] = [
    ["Status", html`<span class="status-dot"></span>${STATUS}`],
    ["Agent", i.agent === null ? val(null) : person(i.agent, 16)],
    ["Runtime", val(null)],
    ["Model", val(i.model)],
    ["Effort", val(i.effort)],
    ["Review agent", i.reviewAgent === null ? val(null) : person(i.reviewAgent, 16)],
    ["Review model", val(i.reviewModel)],
    ["Review effort", val(i.reviewEffort)],
  ];
  return html`<dl class="fields">${rows.map(([k, v]) => html`<dt>${k}</dt><dd>${v}</dd>`)}</dl>`;
}

function projectCard(p: Project, i: Issue): Raw {
  return html`<div class="proj-card"><div class="proj-title">${icon("project", 14)}<a href="${hrefs.project(p)}">${p.title}</a><span class="muted">#${p.number}</span></div>${fieldRows(i)}</div>`;
}

function reviewTimeline(ctx: Ctx, i: Issue): Raw {
  const r = ctx.reviews.get(i.id);
  if (!r) return raw("");
  const verb: Record<ReviewStatus, string> = { approved: "approved this issue", change: "asked for a change", question: "asked a question" };
  const ic = { approved: "check", change: "comment-edit", question: "question" } as const;
  return html`<div class="tl-event"><span class="tl-badge rv-${r.status}">${icon(ic[r.status], 14)}</span><span>${avatar("Owner", 20)} <strong>Owner</strong> ${verb[r.status]}</span><span class="muted">${when(r.updatedAt)}</span></div>
    <div class="comment-box review-comment"><div class="comment-head">${avatar("Owner", 24)}<strong>Owner</strong>${markPill(ctx.reviews, i.id)}<span class="muted">reviewed ${when(r.updatedAt)}</span><a class="btn-link sm" href="#rc-${i.id}" data-focus="rc-${i.id}">${icon("pencil", 14)}Edit</a></div>
    <div class="comment-body markdown">${r.comment.trim() ? renderMarkdown(r.comment) : html`<p class="muted">No comment.</p>`}</div></div>`;
}

/** The review box: the same verdict buttons and comment box as everywhere, with a Write and Preview toggle. */
function reviewBox(ctx: Ctx, i: Issue): Raw {
  const off = ctx.reviews.online ? "" : "disabled";
  const btn = (s: ReviewStatus, key: string, ic: "check" | "comment-edit" | "question"): Raw =>
    html`<button type="button" class="btn v-${s}" data-act="r-verdict" data-id="${i.id}" data-status="${s}" data-what="${i.title}" data-key="${i.id}|${s}" aria-pressed="${ctx.reviews.status(i.id) === s ? "true" : "false"}" ${raw(off)}>${icon(ic, 14)}${STATUS_VERB[s]}<kbd class="key-hint">${key}</kbd></button>`;
  return html`<section class="box side-box review-box" aria-labelledby="review-h" data-review-for="${i.id}">
    <h3 id="review-h">Review</h3>
    <div class="rv-state" data-for="${i.id}" aria-live="polite">${verdictLine(ctx, i.id)}</div>
    <div class="verdicts" role="group" aria-label="Review verdict">${btn("approved", "a", "check")}${btn("change", "r", "comment-edit")}${btn("question", "q", "question")}</div>
    ${commentBox(ctx, i.id, { label: "Review comment", preview: true })}
  </section>`;
}

export function issueView(ctx: Ctx, i: Issue): View {
  const repo = ctx.model.repos.get(i.repoFull);
  if (!repo) throw new Error(`Unknown repo ${i.repoFull}`);
  const ms = ctx.model.milestoneOf(i);
  const msStats = milestoneStats(ctx, ms);
  const prev = repo.issues[i.number - 2];
  const next = repo.issues[i.number];
  const crumb = i.parent
    ? html`<span class="crumb-parent">Sub-issue of ${kindIcon(i.parent.kind, 14)}<a href="${hrefs.issue(i.parent)}">${titleHtml(i.parent.title)}</a><span class="muted">${i.parent.repoFull}#${i.parent.number}</span></span>`
    : html`<span class="crumb-parent muted">Top-level ${i.kind.toLowerCase()} · no parent</span>`;
  const subs = i.children.length
    ? html`<section class="box" id="sub-issues" aria-labelledby="sub-h"><div class="box-head"><h2 id="sub-h">${icon("sub", 16)}Sub-issues</h2><span class="counter">0 / ${i.children.length}</span>${progressBar(0, i.children.length, "Sub-issue progress: 0% complete", "slim")}<span class="muted">0% Done</span></div>
        <ul class="rows">${join(i.children.map((c) => miniRow(ctx, c, i)))}</ul></section>`
    : "";
  const rel = (title: string, list: readonly Issue[], id: string): Raw =>
    html`<section class="box" id="${id}" aria-label="${title}"><div class="box-head"><h2>${icon(id === "blocked-by" ? "blocked" : "link", 16)}${title}</h2><span class="counter">${list.length}</span></div>${list.length ? html`<ul class="rows">${join(list.map((b) => miniRow(ctx, b, i, { tag: true })))}</ul>` : html`<p class="empty muted">No issues.</p>`}</section>`;
  const relations = i.blockedBy.length + i.blocking.length > 0 ? html`<div class="relationships" id="relationships">${rel("Blocked by", i.blockedBy, "blocked-by")}${rel("Blocking", i.blocking, "blocking")}</div>` : "";
  const nav = html`<span class="pn">${prev ? html`<a class="btn sm" href="${hrefs.issue(prev)}" title="Previous issue (k)" aria-label="Previous issue">${icon("chevron-right", 14, "flip")}</a>` : ""}${next ? html`<a class="btn sm" href="${hrefs.issue(next)}" title="Next issue (j)" aria-label="Next issue">${icon("chevron-right", 14)}</a>` : ""}</span>`;
  const projects = ctx.model.projectsOf(i);
  const span = mapData(ctx).span(i);
  const side = html`
    ${reviewBox(ctx, i)}
    <section class="side-box"><h3>Assignees</h3>${i.agent ? person(i.agent, 20) : html`<span class="muted">No one: parent issue</span>`}</section>
    <section class="side-box"><h3>Labels</h3><div class="labels">${i.labels.map((l) => labelPill(l, hrefs.issues(repo, { q: `is:open label:${l.name.includes(" ") ? `"${l.name}"` : l.name}` })))}</div></section>
    <section class="side-box"><h3>Type</h3>${typeBadge(i.kind)}</section>
    <section class="side-box"><h3>Projects</h3>${projects.length ? projects.map((p) => projectCard(p, i)) : html`<span class="muted">None yet</span>`}</section>
    <section class="side-box"><h3>Milestone</h3><a class="ms-link" href="${hrefs.milestone(ms)}">${icon("milestone", 14)}${ms.title}</a>${progressBar(0, ms.issues.length, `${ms.title}: 0% complete`)}<div class="muted sm">0% complete · ${plural(ms.issues.length, "open issue")}</div><div class="ms-nums muted sm">${reviewBar(msStats.approved, msStats.change, msStats.question, msStats.total, "Review progress")}<span>${msStats.approved + msStats.change + msStats.question}/${msStats.total} reviewed</span></div></section>
    <section class="side-box"><h3>Relationships</h3><ul class="rel-list"><li>${icon("blocked", 14)}<a href="#blocked-by" data-scroll="blocked-by">Blocked by</a><span class="counter">${i.blockedBy.length}</span></li><li>${icon("link", 14)}<a href="#blocking" data-scroll="blocking">Blocking</a><span class="counter">${i.blocking.length}</span></li>${span ? html`<li>${icon("roadmap", 14)}<a href="${hrefs.plan(i.kind === "Task" ? { sel: `t:${i.id}` } : {})}">${stepText(span)} on the plan chart</a><span class="muted sm">${span[0] === 1 ? "can start first" : "after its blockers"}</span></li>` : ""}</ul></section>
    <section class="side-box"><h3>Development</h3><p class="muted sm">${icon("branch", 14)} Nothing yet. Branches and pull requests appear here once the issue is built.</p></section>`;
  return {
    title: `${i.title} · ${i.repoFull}#${i.number}`,
    body: html`${repoHeader(ctx, repo, "issues")}<div class="container page-body issue-page">
      <header class="issue-head"><h1 class="issue-title"><span class="t">${titleHtml(i.title)}</span> <span class="num">#${i.number}</span></h1>${nav}</header>
      <div class="issue-sub"><span class="state-badge open">${icon("issue-open", 16)}Open</span>${typeBadge(i.kind)}${crumb}<span class="muted key-line">plan key <code>${i.id}</code></span></div>
      <div class="issue-layout">
        <div class="issue-main">
          <div class="comment-box"><div class="comment-head">${avatar("Agent", 24)}<strong>Agent</strong><span class="muted">planned this issue from ${i.plan}</span></div><div class="comment-body markdown" data-text-for="${i.id}">${issueText(i.id)}</div></div>
          ${subs}${relations}
          <div id="review-timeline" class="timeline">${reviewTimeline(ctx, i)}</div>
        </div>
        <aside class="issue-side" aria-label="Issue details">${side}</aside>
      </div></div>`,
    onReview: (id) => {
      if (id !== null && id !== i.id) return false;
      const tl = document.querySelector("#review-timeline");
      if (tl) tl.innerHTML = reviewTimeline(ctx, i).value;
      return false;
    },
  };
}
