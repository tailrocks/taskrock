import { repoHeader } from "./chrome";
import type { Ctx, View } from "./ctx";
import { esc, html, join, plural, raw, type Raw } from "./html";
import { icon } from "./icons";
import { milestoneStats } from "./issues";
import { renderMarkdown } from "./md";
import type { Issue, Project } from "./model";
import { statusOf } from "./model";
import { hrefs } from "./router";
import type { ReviewStatus } from "./schema";
import { OUTDATED_TEXT, STATUS_LABEL, STATUS_VERB } from "./reviews";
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

export function issueBody(i: Issue): Raw {
  const md = i.sections.map((s) => `## ${s.heading}\n\n${s.body}`).join("\n\n");
  return renderMarkdown(md);
}

function fieldRows(i: Issue): Raw {
  const val = (v: string | null): Raw => (v === null ? html`<span class="muted" title="No value in the plan">—</span>` : html`${v}`);
  const rows: [string, Raw][] = [
    ["Status", html`<span class="status-dot"></span>${statusOf(i)}`],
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
  const ic = { approved: "check", change: "x", question: "question" } as const;
  return html`<div class="tl-event"><span class="tl-badge rv-${r.status}">${icon(ic[r.status], 14)}</span><span>${avatar("Owner", 20)} <strong>Owner</strong> ${verb[r.status]}</span><span class="muted">${when(r.updatedAt)}</span></div>
    <div class="comment-box review-comment"><div class="comment-head">${avatar("Owner", 24)}<strong>Owner</strong>${markPill(ctx.reviews, i.id)}<span class="muted">reviewed ${when(r.updatedAt)}</span><button type="button" class="btn-link sm" data-act="edit-review">${icon("pencil", 14)}Edit</button></div>
    <div class="comment-body markdown">${r.comment.trim() ? renderMarkdown(r.comment) : html`<p class="muted">No comment.</p>`}</div></div>`;
}

export function saveLine(ctx: Ctx, id: string): Raw {
  if (!ctx.reviews.online) return html`<span class="sv bad" role="alert">Review server unreachable${ctx.reviews.loadError ? `: ${ctx.reviews.loadError}` : ""}. Reviews cannot be saved.</span>`;
  const s = ctx.reviews.saveState(id);
  switch (s.state) {
    case "queued":
    case "saving":
      return html`<span class="sv">Saving…</span>`;
    case "saved":
      return html`<span class="sv ok">${icon("check", 12)}Saved</span>`;
    case "failed":
      return html`<span class="sv bad" role="alert">Not saved: ${s.error} <button class="btn-link" type="button" data-act="retry" data-id="${id}">Retry</button></span>`;
    case "idle":
      return raw("");
  }
}

const markPillOrNone = (ctx: Ctx, id: string): Raw => (ctx.reviews.get(id) ? markPill(ctx.reviews, id) : html`<span class="muted fw">not reviewed</span>`);

/** When the text changed since the mark was made: say so, and offer the one-click confirm. */
function staleBlock(ctx: Ctx, id: string): Raw {
  const m = ctx.reviews.get(id);
  if (!m || !m.outdated) return raw("");
  return html`<p class="rv-stale-note">${OUTDATED_TEXT}. You said: ${STATUS_LABEL[m.status]}.</p><button type="button" class="btn sm" data-act="r-confirm" data-id="${id}">${icon("check", 14)}Still true: ${STATUS_LABEL[m.status]}</button>`;
}

function reviewBox(ctx: Ctx, i: Issue): Raw {
  const cur = ctx.reviews.status(i.id);
  const r = ctx.reviews.get(i.id);
  const text = ctx.reviews.draft(i.id) ?? r?.comment ?? "";
  const off = ctx.reviews.online ? "" : "disabled";
  const btn = (s: ReviewStatus, key: string, ic: "check" | "comment-edit" | "question"): Raw =>
    html`<button type="button" class="btn v-${s}" data-act="verdict" data-status="${s}" aria-pressed="${cur === s ? "true" : "false"}" ${raw(off)}>${icon(ic, 14)}${STATUS_VERB[s]}<kbd>${key}</kbd></button>`;
  return html`<section class="box side-box review-box" aria-labelledby="review-h" data-review-for="${i.id}">
    <h3 id="review-h">Review ${markPillOrNone(ctx, i.id)}</h3>
    <div class="rv-stale-slot">${staleBlock(ctx, i.id)}</div>
    <div class="verdicts" role="group" aria-label="Review verdict">${btn("approved", "a", "check")}${btn("change", "r", "comment-edit")}${btn("question", "q", "question")}</div>
    <div class="composer">
      <div class="composer-bar"><span class="seg-btns" role="group" aria-label="Comment mode"><button type="button" class="btn-seg" data-act="mode" data-mode="write" aria-pressed="true">Write</button><button type="button" class="btn-seg" data-act="mode" data-mode="preview" aria-pressed="false">Preview</button></span></div>
      <textarea id="review-comment" class="composer-text" rows="5" placeholder="Leave a review comment. Markdown is supported." aria-label="Review comment" ${raw(off)}>${text}</textarea>
      <div id="review-preview" class="markdown composer-preview" hidden></div>
      <div class="composer-foot"><span class="muted hint">Pick a verdict to save. Typing autosaves.</span>
        <span class="foot-btns">${r ? html`<button type="button" class="btn sm" data-act="clear-review" ${raw(off)}>Remove review</button>` : ""}<button type="button" class="btn btn-primary sm" data-act="save-review" ${raw(r ? off : "disabled")}>Save review</button></span></div>
    </div>
    <div class="save-line" id="save-line" aria-live="polite">${saveLine(ctx, i.id)}</div>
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
  const depthText = i.waveMin === i.waveMax ? `Depth ${i.waveMin}` : `Depth ${i.waveMin} to ${i.waveMax}`;
  const side = html`
    ${reviewBox(ctx, i)}
    <section class="side-box"><h3>Assignees</h3>${i.agent ? person(i.agent, 20) : html`<span class="muted">No one: parent issue</span>`}</section>
    <section class="side-box"><h3>Labels</h3><div class="labels">${i.labels.map((l) => labelPill(l, hrefs.issues(repo, { q: `is:open label:${l.name.includes(" ") ? `"${l.name}"` : l.name}` })))}</div></section>
    <section class="side-box"><h3>Type</h3>${typeBadge(i.kind)}</section>
    <section class="side-box"><h3>Projects</h3>${projects.length ? projects.map((p) => projectCard(p, i)) : html`<span class="muted">None yet</span>`}</section>
    <section class="side-box"><h3>Milestone</h3><a class="ms-link" href="${hrefs.milestone(ms)}">${icon("milestone", 14)}${ms.title}</a>${progressBar(0, ms.issues.length, `${ms.title}: 0% complete`)}<div class="muted sm">0% complete · ${plural(ms.issues.length, "open issue")}</div><div class="ms-nums muted sm">${reviewBar(msStats.approved, msStats.change, msStats.question, msStats.total, "Review progress")}<span>${msStats.approved + msStats.change + msStats.question}/${msStats.total} reviewed</span></div></section>
    <section class="side-box"><h3>Relationships</h3><ul class="rel-list"><li>${icon("blocked", 14)}<a href="#blocked-by" data-scroll="blocked-by">Blocked by</a><span class="counter">${i.blockedBy.length}</span></li><li>${icon("link", 14)}<a href="#blocking" data-scroll="blocking">Blocking</a><span class="counter">${i.blocking.length}</span></li><li>${icon("roadmap", 14)}<span>${depthText}</span><span class="muted sm">${i.waveMin === 1 ? "no blockers" : "after its blockers"}</span></li></ul></section>
    <section class="side-box"><h3>Development</h3><p class="muted sm">${icon("branch", 14)} Nothing yet. Branches and pull requests appear here once the issue is built.</p></section>`;
  return {
    title: `${i.title} · ${i.repoFull}#${i.number}`,
    body: html`${repoHeader(ctx, repo, "issues")}<div class="container page-body issue-page">
      <header class="issue-head"><h1 class="issue-title"><span class="t">${titleHtml(i.title)}</span> <span class="num">#${i.number}</span></h1>${nav}</header>
      <div class="issue-sub"><span class="state-badge open">${icon("issue-open", 16)}Open</span>${typeBadge(i.kind)}${crumb}<span class="muted key-line">plan key <code>${i.id}</code></span></div>
      <div class="issue-layout">
        <div class="issue-main">
          <div class="comment-box"><div class="comment-head">${avatar("Agent", 24)}<strong>Agent</strong><span class="muted">planned this issue from ${i.plan}</span></div><div class="comment-body markdown">${issueBody(i)}</div></div>
          ${subs}${relations}
          <div id="review-timeline" class="timeline">${reviewTimeline(ctx, i)}</div>
        </div>
        <aside class="issue-side" aria-label="Issue details">${side}</aside>
      </div></div>`,
    after: (root) => {
      const ta = root.querySelector("#review-comment");
      if (ta instanceof HTMLTextAreaElement) autosize(ta);
    },
    onReview: (id) => {
      if (id !== null && id !== i.id) return false;
      patchReview(ctx, i);
      return false;
    },
  };
}

function autosize(ta: HTMLTextAreaElement): void {
  ta.style.height = "auto";
  ta.style.height = `${Math.min(ta.scrollHeight + 2, 420)}px`;
}

/** Update the review box and timeline in place, without touching what the owner is typing. */
export function patchReview(ctx: Ctx, i: Issue): void {
  const cur = ctx.reviews.status(i.id);
  const box = document.querySelector("[data-review-for]");
  if (!(box instanceof HTMLElement) || box.dataset["reviewFor"] !== i.id) return;
  for (const b of box.querySelectorAll<HTMLButtonElement>("[data-act=verdict]")) b.setAttribute("aria-pressed", b.dataset["status"] === cur ? "true" : "false");
  const h = box.querySelector("h3");
  if (h) h.innerHTML = `Review ${markPillOrNone(ctx, i.id).value}`;
  const stale = box.querySelector(".rv-stale-slot");
  if (stale) stale.innerHTML = staleBlock(ctx, i.id).value;
  const save = box.querySelector<HTMLButtonElement>("[data-act=save-review]");
  if (save) save.disabled = !ctx.reviews.get(i.id) || !ctx.reviews.online;
  const foot = box.querySelector(".foot-btns");
  if (foot) {
    const has = foot.querySelector("[data-act=clear-review]");
    const marked = ctx.reviews.get(i.id) !== null;
    if (marked && !has) foot.insertAdjacentHTML("afterbegin", `<button type="button" class="btn sm" data-act="clear-review">Remove review</button>`);
    if (!marked && has) has.remove();
  }
  const line = box.querySelector("#save-line");
  if (line) line.innerHTML = saveLine(ctx, i.id).value;
  const tl = document.querySelector("#review-timeline");
  if (tl) tl.innerHTML = reviewTimeline(ctx, i).value;
}

export { esc };
