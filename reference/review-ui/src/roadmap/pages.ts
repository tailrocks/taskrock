import { html, join, plural, type Raw } from "../html";
import { icon, logo } from "../icons";
import { blankslate, counter } from "../ui";
import { open, outcome, owners, repos, route, verified, type Item, type Snapshot } from "./model";
import { filters, milestones, overview, projects } from "./overview";
import { appearance, confidence, copyValue, link, panel, relations, select, status, title } from "./parts";

function directory(s: Snapshot, tasks: Item[], project?: Item) {
  const options = (values: string[]) => new Map(values.sort().map(v => [v, v]));
  const orgs = (i: Item) => repos(i).map(r => r.split("/")[0] ?? "");
  const epics = s.report.items.filter(i => i.type === "Epic" && (!project || s.ancestors(i).includes(project)));
  const nav = project && html`<aside class="panel tree"><h2>Scope</h2>
    <a class="interactive" href="${route(project)}">All tasks ${counter(tasks.length)}</a>
    ${epics.map(i => html`<a class="interactive" href="${route(project)}?epic=${i.key}" style="padding-inline-start:${16 * s.ancestors(i).length}px">
      ${title(i)} ${counter(s.leaves(i).length)}</a>
      <p><a href="${route(i)}">Open ${i.key}</a> · ${confidence(i)}</p>`)}
  </aside>`;
  const entry = (i: Item) => html`<article data-key="${i.key}" data-name="${i.id} ${i.title}" data-state="${s.filters(i).join(" ")}"
    data-owner="${JSON.stringify(owners(i))}" data-org="${JSON.stringify(orgs(i))}"
    data-epic="${s.ancestors(i).map(a => a.key).join(" ")}"
    data-steps="Step ${(s.steps.get(i.id) ?? 0) + 1}" data-date="${i.deadline ? s.day(Date.parse(i.deadline)) : "Unscheduled"}"
    data-repo="${i.repo ?? "Local"}">
    <div><div class="line"><code>${i.key}</code> ${status(i)}</div><h3>${link(i)}</h3>
      <small>${owners(i).join(", ")} · ${s.when(i.deadline)}</small></div>
    <button class="interactive" data-select="${i.key}" aria-label="Dependencies of ${i.key}">${icon("branch")} Details</button>
  </article>`;
  return html`<div class="directory">
    <form class="interactive" role="search"><label>${icon("search")}<input type="search" name="q"
      placeholder="Find a task" aria-label="Task key or title"></label>
      ${select("state", "All states", filters)}${select("owner", "All owners", options(tasks.flatMap(owners)))}
      ${select("org", "All organizations", options(tasks.flatMap(orgs)))}
      ${select("by", "By step", new Map([["date", "By date"], ["repo", "By repository"]]))}
      <button type="reset">Clear filters</button>
    </form>
    <div class="lanes">${nav}
      <section class="panel results"><h2 aria-live="polite">${plural(tasks.length, "task")}</h2>
        <div class="rows">${tasks.map(entry)}</div>
        <div class="empty" hidden>${blankslate("No matching tasks", "Clear filters to see the full list.")}</div>
      </section>
      <aside class="panel interactive inspector" aria-label="Selected task">
        ${tasks.map(i => html`<article data-info="${i.key}" hidden><small>Selected task</small>
          <h3>${link(i)}</h3><p>${outcome(i)}</p>${relations(s, i)}</article>`)}
      </aside>
    </div>
  </div>`;
}

function projectPage(s: Snapshot, p: Item) {
  const tasks = s.leaves(p);
  const risks = tasks.filter(i => open(i) && (i.late || i.status === "blocked" || i.confidence !== "on-schedule"));
  const goals = s.milestones.filter(m => m.parent === p.key || tasks.some(t => t.milestone === m.key || m.tracks === t.key));
  return html`<a href="#/projects">${icon("arrow-left")} Projects</a>
    <div class="grid"><div><div class="line">${status(p)} · ${confidence(p)}</div><h1>${title(p)}</h1>
      <p>${outcome(p)}</p><p>${tasks.filter(verified).length} of ${plural(tasks.length, "task")} verified.</p>
      ${risks.map(i => html`<div class="line">${link(i)} ${status(i)} ${confidence(i)}</div>`)}
      <details><summary>Project notes and checks</summary><pre class="markdown">${p.body}</pre>${relations(s, p)}</details>
    </div>${milestones(s, goals)}</div>${directory(s, tasks, p)}`;
}

function issuePage(s: Snapshot, i: Item) {
  const reviewer = Object.entries(i.routing).filter(([k]) => k === "review_agent").map(([, v]) => v);
  const members = i.type === "Milestone" ? s.tasks.filter(t => t.milestone === i.key) : s.leaves(i);
  return html`<div class="line crumbs"><a href="#/overview">Overview</a>
    ${s.ancestors(i).map(a => html`${icon("chevron-right")} ${link(a)}`)} ${icon("chevron-right")} ${i.type}</div>
    ${copyValue(i.id, "key")}<h1>${title(i)}</h1>
    <div class="line">${status(i)} · ${confidence(i)} · ${i.repo ?? "Local"}</div>
    <div class="grid issue"><div>${panel(verified(i) ? "Verified" : "Proof still needed", html`
      ${i.seen ? html`<p>${i.seen.proof}</p><small>${i.seen.by} · ${s.when(i.seen.at)}</small>` :
        i.waiting_on.length ? html`<p>First finish ${join(i.waiting_on.map(k => link(s.item(k))), ", ")}.</p>` :
        html`<p>${i.hold || "Complete the checks below and record the result."}</p>`}
      <pre class="markdown">${i.body}</pre>
      <small>${i.source.file} · line ${i.source.line}</small>`)}
    ${members.length > 0 && panel("Tasks", html`${members.map(t => html`<div class="line">${link(t)} ${status(t)}</div>`)}`)}
    </div><div>${panel("Dependencies", relations(s, i), html`<a href="#/blockers">All blockers ${icon("arrow-right")}</a>`)}
    ${panel("Schedule", html`<dl><div><dt>Deadline</dt><dd>${s.when(i.deadline)}</dd></div>
      <div><dt>Owners</dt><dd>${owners(i).join(", ")}</dd></div>
      <div><dt>Reviewers</dt><dd>${reviewer.join(", ") || "Unassigned"}</dd></div>
      ${i.milestone && html`<div><dt>Milestone</dt><dd>${link(s.item(i.milestone))}</dd></div>`}</dl>
      ${i.moves.map(m => html`<article><b>${s.when(m.from)} → ${s.when(m.to)}</b>
        <p>${m.reason}</p><small>${m.by} · ${s.when(m.at)}</small></article>`)}`)}</div></div>`;
}

function blockers(s: Snapshot) {
  const concerned = s.report.items.filter(i => i.blocks.length || i.blocked_by.length || i.waiting_on.length || i.status === "blocked");
  return html`<h1>Blockers</h1><p>${plural(s.tasks.filter(i => i.status === "blocked").length, "blocked task")} ·
    ${plural(s.milestones.filter(i => i.status === "blocked").length, "blocked milestone")}</p>
    <div class="dependencies">${concerned.length ? concerned.map(i => panel(i.key, html`
      <h3>${link(i)}</h3><small>${i.repo ?? "Local"} · ${i.type}</small><div class="line">${status(i)}</div>
      ${relations(s, i)}`)) : blankslate("No blockers", "No prerequisites or holds are recorded.", "branch")}</div>`;
}

export function pages(s: Snapshot) {
  const nav = ["Overview", "Projects", "Tasks", "Blockers"];
  const view = (path: string, content: Raw) => html`<section tabindex="-1" id="${path.slice(1)}" class="view">${content}</section>`;
  return html`<header><a class="brand" href="#/overview">${logo()}taskrock</a>
    <nav>${nav.map(n => html`<a href="#/${n.toLowerCase()}">${n}</a>`)}</nav>
    <div class="meta">Local only · ${s.today} · ${s.when(new Date(s.at).toISOString()).split(" · ").at(-1)} ${s.report.plan.zone}</div>
    ${appearance()}</header>
    <main>${view("#/overview", overview(s))}
      ${view("#/projects", html`<h1>Projects</h1>${projects(s)}`)}
      ${view("#/tasks", html`<h1>Tasks</h1>${directory(s, s.tasks)}`)}
      ${view("#/blockers", blockers(s))}
      ${s.report.items.map(i => view(route(i), i.type === "Project" ? projectPage(s, i) : issuePage(s, i)))}
      <div hidden id="missing">${blankslate("Page not found", html`<a href="#/overview">Return to the overview</a>`)}</div>
    </main>`;
}
