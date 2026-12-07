import type { Ctx, View } from "./ctx";
import { html, join, plural, type Raw } from "./html";
import { icon } from "./icons";
import { issueRow } from "./issues";
import { matcher, parseQuery } from "./query";
import { hrefs, withParams } from "./router";
import { blankslate, counter, PAGE_SIZE, pager } from "./ui";

export function searchView(ctx: Ctx, params: URLSearchParams): View {
  const q = (params.get("q") ?? "").trim();
  const parsed = parseQuery(q);
  const type = params.get("type") === "repos" ? "repos" : params.get("type") === "projects" ? "projects" : "issues";
  const words = parsed.words;
  const accept = matcher(q, ctx.match);
  const score = (title: string, key: string): number => {
    const t = title.toLowerCase();
    const w = words.join(" ");
    if (words.length === 1 && key.toLowerCase() === w) return 0;
    if (t.startsWith(w)) return 1;
    return t.includes(w) ? 2 : 3;
  };
  const issues = q ? ctx.model.issues.filter(accept).sort((a, b) => score(a.title, a.key) - score(b.title, b.key) || a.order - b.order) : [];
  const textOnly = parsed.terms.length === 0;
  const hit = (s: string): boolean => words.every((w) => s.toLowerCase().includes(w));
  const repos = q && textOnly ? [...ctx.model.repos.values()].filter((r) => hit(`${r.full} ${r.description}`)) : [];
  const projects = q && textOnly ? ctx.model.projects.filter((p) => hit(`${p.title} ${p.org} ${p.description}`)) : [];
  const list = type === "issues" ? issues : type === "repos" ? repos : projects;
  const pages = Math.max(1, Math.ceil(list.length / PAGE_SIZE));
  const page = Math.min(pages, Math.max(1, Number(params.get("page")) || 1));
  const start = (page - 1) * PAGE_SIZE;
  const nav = (id: string, label: string, n: number, ic: "issue-open" | "repo" | "project"): Raw =>
    html`<a href="${withParams("#/search", { type: id === "issues" ? null : id, page: null }, params)}" ${type === id ? html`aria-current="page"` : ""}>${icon(ic)}${label}${counter(n)}</a>`;

  let results: Raw;
  if (!q) results = blankslate("Search the roadmap", html`Type a title word, a key such as <code>A2-7</code>, or filters like <code>label:owner</code> and <code>milestone:"Plan 01 Atlas"</code>.`);
  else if (list.length === 0) results = blankslate(`No results for ${q}`, "Try fewer words, or search by plan key such as F0-4.");
  else if (type === "issues") results = html`<ul class="rows">${join(issues.slice(start, start + PAGE_SIZE).map((i) => issueRow(ctx, i, { showRepo: true, words })))}</ul>`;
  else if (type === "repos") results = html`<ul class="repo-list">${join(repos.slice(start, start + PAGE_SIZE).map((r) => html`<li class="repo-row"><div class="row-main"><div class="row-title">${icon("repo", 16)}<a class="row-link repo-name" href="${hrefs.issues(r)}">${r.full}</a></div><p class="repo-d">${r.description}</p><div class="row-meta">${plural(r.issues.length, "planned issue")}</div></div></li>`))}</ul>`;
  else results = html`<ul class="proj-list">${join(projects.slice(start, start + PAGE_SIZE).map((p) => html`<li class="proj-row"><span class="proj-ico">${icon("project", 18)}</span><div class="row-main"><div class="row-title"><a class="row-link" href="${hrefs.project(p)}">${p.org} / ${p.title}</a><span class="muted">#${p.number}</span></div><div class="row-meta">${p.description}</div></div></li>`))}</ul>`;

  return {
    title: q ? `Search: ${q}` : "Search",
    body: html`<div class="container page-body"><div class="two-col search-page"><aside><nav class="side-nav" aria-label="Result types"><h2 class="visually-hidden">Filter by</h2>${nav("issues", "Issues", issues.length, "issue-open")}${nav("repos", "Repositories", repos.length, "repo")}${nav("projects", "Projects", projects.length, "project")}</nav></aside>
      <div class="main-col"><div class="search-head"><h1 class="page-h">${q ? plural(list.length, type === "issues" ? "issue" : type === "repos" ? "repository" : "project", type === "repos" ? "repositories" : undefined) : "Search"}</h1>${q ? html`<span class="muted">for <code>${q}</code></span>` : ""}</div>
      <div class="box">${results}</div>${pager(page, pages, (n) => withParams("#/search", { page: n === 1 ? null : String(n) }, params))}</div></div></div>`,
  };
}
