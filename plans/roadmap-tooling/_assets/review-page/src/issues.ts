import { repoHeader } from "./chrome";
import type { Ctx, View } from "./ctx";
import { html, join, plural, raw, type Raw } from "./html";
import { icon } from "./icons";
import type { Issue, Milestone, Repo } from "./model";
import { clearTerm, hasTerm, matcher, parseQuery, SORTS, sortIssues, sortOf, toggleTerm, withoutState } from "./query";
import { OUTDATED_LABEL, STATUS_LABEL } from "./reviews";
import { hrefs, withParams } from "./router";
import { avatar, blankslate, blockedPill, counter, dropdown, kindIcon, labelPill, markPill, PAGE_SIZE, pager, progressBar, queryHref, reviewBar, subPill, titleHtml } from "./ui";

export function issueRow(ctx: Ctx, i: Issue, o: { showRepo?: boolean; words?: readonly string[] } = {}): Raw {
  const repo = ctx.model.repos.get(i.repoFull);
  const labelHref = (name: string): string => (repo ? hrefs.issues(repo, { q: `is:open label:${name.includes(" ") ? `"${name}"` : name}` }) : "#/");
  return html`<li class="row" data-issue="${i.id}">
    <span class="row-ico">${kindIcon(i.kind)}</span>
    <div class="row-main">
      <div class="row-title"><a class="row-link" href="${hrefs.issue(i)}">${titleHtml(i.title, o.words)}</a>${i.labels.map((l) => labelPill(l, labelHref(l.name)))}</div>
      <div class="row-meta"><span>${o.showRepo ? `${i.repoFull}#${i.number}` : `#${i.number}`}</span><span class="dot">·</span><span class="meta-ms">${icon("milestone", 12)}${i.milestone}</span><span class="dot">·</span><span class="key">${i.key}</span>${i.parent ? html`<span class="dot">·</span><span class="meta-parent">${icon("sub", 12)}${titleHtml(i.parent.title)}</span>` : ""}</div>
    </div>
    <div class="row-side">${blockedPill(i)}<span class="rv-slot" data-for="${i.id}">${markPill(ctx.reviews, i.id)}</span>${subPill(i)}${avatar(i.agent, 20)}</div>
  </li>`;
}

export function milestoneStats(ctx: Ctx, m: { issues: readonly Issue[] }): { total: number; approved: number; change: number; question: number } {
  const { total, approved, change, question } = ctx.reviews.tally(m.issues.map((i) => i.id));
  return { total, approved, change, question };
}

interface Scope {
  readonly repo: Repo;
  readonly milestone: Milestone | null;
  readonly base: string; // route href without params
  readonly params: URLSearchParams;
}

function listBlock(ctx: Ctx, s: Scope): Raw {
  const pool = s.milestone ? s.milestone.issues : s.repo.issues;
  const q = (s.params.get("q") ?? "").trim() || "is:open";
  const match = matcher(q, ctx.match);
  const hits = sortIssues(pool.filter(match), sortOf(q));
  const total = withoutState(q) === "" ? pool.length : pool.filter(matcher(withoutState(q), ctx.match)).length;
  const closedMode = hasTerm(q, "is", "closed");
  const pages = Math.max(1, Math.ceil(hits.length / PAGE_SIZE));
  const page = Math.min(pages, Math.max(1, Number(s.params.get("page")) || 1));
  const rows = hits.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  const words = parseQuery(q).words;
  const go = (nq: string): string => queryHref(s.base, nq, {}, s.params);
  const tally = (f: (i: Issue) => string[]): Map<string, number> => {
    const m = new Map<string, number>();
    for (const i of pool) for (const v of f(i)) m.set(v, (m.get(v) ?? 0) + 1);
    return m;
  };
  const labels = tally((i) => i.labels.map((l) => l.name));
  const agents = tally((i) => (i.agent ? [i.agent] : []));
  const tog = (key: string, v: string): { href: string; selected: boolean } => ({ href: go(toggleTerm(q, key, v)), selected: hasTerm(q, key, v) });
  const dds = [
    dropdown("Labels", [...labels].sort().map(([n, c]) => ({ ...tog("label", n), text: n, count: c }))),
    s.milestone ? raw("") : dropdown("Milestones", s.repo.milestones.map((m) => ({ ...tog("milestone", m.title), text: m.title, count: m.issues.length }))),
    dropdown("Assignee", [...agents].sort().map(([n, c]) => ({ ...tog("assignee", n), text: n, count: c })).concat([{ ...tog("no", "assignee"), text: "Assigned to nobody", count: pool.filter((i) => !i.agent).length }])),
    dropdown("Type", (["Initiative", "Epic", "Task"] as const).map((k) => ({ ...tog("type", k), text: k, count: pool.filter((i) => i.kind === k).length }))),
    dropdown("Review", [["approved", STATUS_LABEL.approved], ["change", STATUS_LABEL.change], ["question", STATUS_LABEL.question], ["stale", OUTDATED_LABEL], ["none", "Not reviewed"]].map(([v = "", t = ""]) => ({ ...tog("review", v), text: t }))),
    dropdown("Sort", SORTS.map((o) => ({ href: go(o.id === "plan" ? clearTerm(q, "sort") : toggleTerm(q, "sort", o.id)), selected: sortOf(q) === o.id, text: o.label }))),
  ];
  const clear = s.params.has("q") && q !== "is:open" ? html`<a class="clear-query" href="${withParams(s.base, {})}">${icon("x", 14)}Clear current search query, filters, and sorts</a>` : "";
  const st = milestoneStats(ctx, { issues: pool });
  return html`<form class="filter-bar" role="search" data-act="query-form" data-base="${s.base}" data-keep="${s.params.toString()}">
      <label class="visually-hidden" for="issue-query">Filter issues</label>
      <div class="query-box">${icon("search", 16)}<input id="issue-query" name="q" type="search" value="${q}" spellcheck="false" autocomplete="off" placeholder="is:open label:owner milestone:&quot;Plan 01 Atlas&quot;"></div>
      <span class="review-progress" title="Reviewed ${st.approved + st.change + st.question} of ${st.total}">${reviewBar(st.approved, st.change, st.question, st.total, `Review progress for ${plural(st.total, "issue")}`)}<span class="muted">${st.approved + st.change + st.question}/${st.total} reviewed</span></span>
    </form>
    ${clear}
    <div class="box list-box">
      <div class="box-head list-head">
        <div class="state-toggle"><a href="${go(toggleTerm(withoutState(q), "is", "open"))}" ${!closedMode ? html`aria-current="true" class="on"` : ""}>${icon("issue-open", 16)}Open <span class="n">${total.toLocaleString("en-US")}</span></a><a href="${go(toggleTerm(withoutState(q), "is", "closed"))}" ${closedMode ? html`aria-current="true" class="on"` : ""}>${icon("issue-closed", 16)}Closed <span class="n">0</span></a></div>
        <div class="filters">${dds}</div>
      </div>
      ${rows.length === 0 ? blankslate("No results matched your search.", html`Plan issues start open, so <code>is:closed</code> is empty. Try removing a filter.`) : html`<ul class="rows" id="list">${join(rows.map((i) => issueRow(ctx, i, { words })))}</ul>`}
    </div>
    <p class="list-foot muted">${hits.length === 0 ? "" : `${(page - 1) * PAGE_SIZE + 1}–${(page - 1) * PAGE_SIZE + rows.length} of ${hits.length.toLocaleString("en-US")}`}</p>
    ${pager(page, pages, (p) => withParams(s.base, { page: p === 1 ? null : String(p) }, s.params))}`;
}

export function issuesView(ctx: Ctx, repo: Repo, params: URLSearchParams): View {
  const base = hrefs.issues(repo);
  return {
    title: `Issues · ${repo.full}`,
    body: html`${repoHeader(ctx, repo, "issues")}<div class="container page-body"><p class="repo-desc muted">${repo.description}</p>${listBlock(ctx, { repo, milestone: null, base, params })}</div>`,
  };
}

export function milestoneView(ctx: Ctx, m: Milestone, params: URLSearchParams): View {
  const st = milestoneStats(ctx, m);
  const head = html`<div class="ms-head"><h2>${icon("milestone", 20)}${m.title}</h2>
    <p class="muted">Milestone of plan ${m.plans.join(", ")}. All issues are planned and open; nothing is closed yet.</p>
    <div class="ms-bars">${progressBar(0, m.issues.length, `${m.title}: 0% complete`)}<span class="muted">0% complete · <strong>${m.issues.length}</strong> open · <strong>0</strong> closed</span></div>
    <div class="ms-bars">${reviewBar(st.approved, st.change, st.question, st.total, "Review progress")}<span class="muted">Reviewed ${st.approved + st.change + st.question}/${st.total}: ${st.approved} approved, ${st.change} with a change asked, ${st.question} with a question</span></div></div>`;
  return {
    title: `${m.title} · ${m.repo.full}`,
    body: html`${repoHeader(ctx, m.repo, "milestones")}<div class="container page-body"><nav class="crumbs" aria-label="Breadcrumb"><a href="${hrefs.milestones(m.repo)}">Milestones</a><span class="sep">/</span><span>${m.title}</span></nav>${head}${listBlock(ctx, { repo: m.repo, milestone: m, base: hrefs.milestone(m), params })}</div>`,
  };
}

export function milestonesView(ctx: Ctx, repo: Repo): View {
  const rows = repo.milestones.map((m) => {
    const st = milestoneStats(ctx, m);
    return html`<li class="ms-row"><div class="ms-main"><h3><a href="${hrefs.milestone(m)}">${m.title}</a></h3><p class="muted">Plan ${m.plans.join(", ")}</p></div>
      <div class="ms-side">${progressBar(0, m.issues.length, `${m.title}: 0% complete`)}
        <div class="ms-nums muted"><strong>0%</strong> complete · ${m.issues.length} open · 0 closed</div>
        <div class="ms-nums muted">${reviewBar(st.approved, st.change, st.question, st.total, "Review progress")}<span>${st.approved + st.change + st.question}/${st.total} reviewed</span></div></div></li>`;
  });
  return {
    title: `Milestones · ${repo.full}`,
    body: html`${repoHeader(ctx, repo, "milestones")}<div class="container page-body"><div class="box"><div class="box-head"><div class="state-toggle"><span class="on">${icon("milestone", 16)}Open <span class="n">${repo.milestones.length}</span></span><span>${icon("issue-closed", 16)}Closed <span class="n">0</span></span></div></div><ul class="ms-list">${join(rows)}</ul></div></div>`,
  };
}

export { counter };
