import { orgHeader } from "./chrome";
import type { Ctx, View } from "./ctx";
import { html, join, plural, type Raw } from "./html";
import { icon } from "./icons";
import type { Org, Project, Repo } from "./model";
import { hrefs, withParams } from "./router";
import { blankslate, counter, reviewBar } from "./ui";

function projectItem(p: Project): Raw {
  return html`<li class="proj-row"><span class="proj-ico">${icon("project", 18)}</span><div class="row-main"><div class="row-title"><a class="row-link" href="${hrefs.project(p)}">${p.title}</a><span class="muted">#${p.number}</span><span class="pill-outline">${p.kind === "portfolio" ? "Portfolio" : "Delivery"}</span></div>
    <div class="row-meta"><span>${p.description}</span><span class="dot">·</span><span>${plural(p.issues.length, "item")}</span></div></div></li>`;
}

function repoItem(ctx: Ctx, r: Repo): Raw {
  const by = (k: string): number => r.issues.filter((i) => i.kind === k).length;
  const { approved: a, change: c, question: q } = ctx.reviews.tally(r.issues.map((i) => i.id));
  return html`<li class="repo-row"><div class="row-main">
      <div class="row-title"><a class="row-link repo-name" href="${hrefs.issues(r)}">${r.name}</a><span class="pill-outline">Private</span></div>
      <p class="repo-d">${r.description}</p>
      <div class="row-meta"><a href="${hrefs.issues(r)}">${icon("issue-open", 12)}${plural(r.issues.length, "open planned issue")}</a><span class="dot">·</span><span>${by("Initiative")} initiatives, ${by("Epic")} epics, ${by("Task")} tasks</span><span class="dot">·</span><a href="${hrefs.milestones(r)}">${icon("milestone", 12)}${plural(r.milestones.length, "milestone")}</a></div></div>
    <div class="repo-side">${reviewBar(a, c, q, r.issues.length, `${r.name} review progress`)}<span class="muted sm">${a + c + q}/${r.issues.length} reviewed</span></div></li>`;
}

export function orgView(ctx: Ctx, org: Org, params: URLSearchParams): View {
  const q = (params.get("q") ?? "").trim().toLowerCase();
  const repos = org.repos.filter((r) => !q || r.name.toLowerCase().includes(q) || r.description.toLowerCase().includes(q));
  const sort = params.get("sort") === "name" ? "name" : "issues";
  repos.sort((a, b) => (sort === "name" ? a.name.localeCompare(b.name) : b.issues.length - a.issues.length || a.name.localeCompare(b.name)));
  const base = hrefs.org(org.name);
  return {
    title: org.name,
    body: html`${orgHeader(org, "repos")}<div class="container page-body org-layout"><div class="org-main">
      <form class="filter-bar" role="search" data-act="query-form" data-base="${base}" data-keep="${params.toString()}"><label class="visually-hidden" for="repo-q">Find a repository</label><div class="query-box">${icon("search", 16)}<input id="repo-q" name="q" type="search" value="${params.get("q") ?? ""}" placeholder="Find a repository…" autocomplete="off"></div>
        <span class="seg-btns" role="group" aria-label="Sort repositories"><a class="btn-seg" href="${withParams(base, { sort: null }, params)}" aria-pressed="${sort === "issues" ? "true" : "false"}">Most issues</a><a class="btn-seg" href="${withParams(base, { sort: "name" }, params)}" aria-pressed="${sort === "name" ? "true" : "false"}">Name</a></span></form>
      <div class="box">${repos.length ? html`<ul class="repo-list">${join(repos.map((r) => repoItem(ctx, r)))}</ul>` : blankslate("No repositories match", "Try another name.")}</div></div>
      <aside class="org-side" aria-label="Projects"><section class="box"><div class="box-head"><h2>${icon("project", 16)}Projects</h2>${counter(org.projects.length)}</div><ul class="proj-list compact">${join(org.projects.map(projectItem))}</ul></section></aside></div>`,
  };
}

export function projectsView(org: Org): View {
  return {
    title: `Projects · ${org.name}`,
    body: html`${orgHeader(org, "projects")}<div class="container page-body"><div class="box"><div class="box-head"><h2>${icon("project", 16)}Projects</h2>${counter(org.projects.length)}</div><ul class="proj-list">${join(org.projects.map(projectItem))}</ul></div></div>`,
  };
}

/** Browse: the planned issues laid out like GitHub, by organization and project. */
export function browseView(ctx: Ctx): View {
  const orgs = [...ctx.model.orgs.values()];
  const all = ctx.model.issues.length;
  return {
    title: "Browse",
    body: html`<div class="container page-body home"><div class="hero"><h1>Browse</h1><p class="muted">All ${all.toLocaleString("en-US")} planned issues of ${ctx.dataset.name}, by organization and project, laid out the way GitHub will show them. Nothing here exists on GitHub yet.</p>
      <p class="muted sm">To review, use the <a href="${hrefs.map({ level: 0 })}">map</a> and your <a href="${hrefs.review()}">review</a>.</p></div>
      <div class="home-grid">${orgs.map((o) => html`<section class="box"><div class="box-head"><h2><span class="org-avatar sm" aria-hidden="true">${o.name.charAt(0).toUpperCase()}</span><a href="${hrefs.org(o.name)}">${o.name}</a></h2><span class="muted">${plural(o.repos.length, "repository", "repositories")} · ${plural(o.issues.length, "issue")}</span></div>
        <ul class="proj-list compact">${join(o.projects.map(projectItem))}</ul>
        <div class="box-foot"><a href="${hrefs.org(o.name)}">All ${o.name} repositories</a></div></section>`)}</div></div>`,
  };
}
