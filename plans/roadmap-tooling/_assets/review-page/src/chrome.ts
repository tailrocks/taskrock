import type { Ctx } from "./ctx";
import { html, plural, type Raw } from "./html";
import { icon } from "./icons";
import type { Org, Repo } from "./model";
import { hrefs } from "./router";
import { counter } from "./ui";

export function repoHeader(ctx: Ctx, repo: Repo, active: "issues" | "milestones"): Raw {
  const projects = ctx.model.projects.filter((p) => p.org === repo.org && p.issues.some((i) => i.repoFull === repo.full));
  const [first] = projects.filter((p) => p.kind === "delivery");
  const projHref = first ? hrefs.project(first, first.issues.every((i) => i.repoFull === repo.full) ? {} : { q: `repo:${repo.name}` }) : hrefs.projects(repo.org);
  const cur = (k: string): Raw => html`${active === k ? html`aria-current="page"` : ""}`;
  return html`<div class="page-head"><div class="container">
    <h1 class="repo-title">${icon("repo", 18)}<a href="${hrefs.org(repo.org)}">${repo.org}</a><span class="sep">/</span><a href="${hrefs.issues(repo)}"><strong>${repo.name}</strong></a><span class="pill-outline">Private</span></h1>
    <nav class="underline-nav" aria-label="Repository">
      <a href="${hrefs.issues(repo)}" ${cur("issues")}>${icon("issue-open")}Issues${counter(repo.issues.length)}</a>
      <a href="${projHref}">${icon("project")}Projects${counter(projects.length)}</a>
      <a href="${hrefs.milestones(repo)}" ${cur("milestones")}>${icon("milestone")}Milestones${counter(repo.milestones.length)}</a>
    </nav>
  </div></div>`;
}

export function orgHeader(org: Org, active: "repos" | "projects"): Raw {
  const kinds = (k: string): number => org.issues.filter((i) => i.kind === k).length;
  return html`<div class="page-head"><div class="container">
    <div class="org-head"><span class="org-avatar" aria-hidden="true">${org.name.charAt(0).toUpperCase()}</span>
      <div><h1>${org.name}</h1><p class="muted">${plural(org.repos.length, "repository", "repositories")} · ${plural(org.issues.length, "planned issue")} (${kinds("Initiative")} initiatives, ${kinds("Epic")} epics, ${kinds("Task")} tasks)</p></div></div>
    <nav class="underline-nav" aria-label="Organization">
      <a href="${hrefs.org(org.name)}" ${active === "repos" ? html`aria-current="page"` : ""}>${icon("repo")}Repositories${counter(org.repos.length)}</a>
      <a href="${hrefs.projects(org.name)}" ${active === "projects" ? html`aria-current="page"` : ""}>${icon("project")}Projects${counter(org.projects.length)}</a>
    </nav>
  </div></div>`;
}
