import { html, titleHtml, type Raw } from "../html";
import { directory, projectPage } from "./directory";
import { actor, legacy, open, owners, route, verified, type Item, type Snapshot } from "./model";
import { blockers, milestones, projects } from "./overview";
import { appearance, badge, confidence, copyValue, counter, engineNotes, late, link, links, progress, relations, status, title } from "./parts";
import { icon } from "./primer";

function issuePage(s: Snapshot, i: Item) {
  const parents = s.ancestors(i);
  const members = i.type === "Milestone" ? s.tasks.filter(t => t.milestone === i.key) : s.leaves(i);
  const section = (name: string, content: Raw | string) => html`<section><h2>${name}</h2>${content}</section>`;
  const move = (m: Item["moves"][number], tracking = false) => html`<article>${icon("calendar")}
    <b>${actor(m.by)}</b> moved the ${tracking ? "milestone" : "deadline"} from ${s.when(m.from)} to ${s.when(m.to)}
    <span class="muted">on ${s.when(m.at)}</span><p>${m.reason}</p></article>`;
  const unmet = i.body.match(/^- \[ \] (.+)/m)?.[1];
  return html`<div class="line crumbs"><a href="#/overview">Overview</a>
    ${parents.map(a => html`${icon("chevron-right")} ${link(a)}`)} ${icon("chevron-right")} ${i.type}</div>
    <h1 class="issue-title">${title(i)} <span class="key">#${i.key}</span></h1>
    <div class="line issue-head">${status(i)} ${late(i)} ${copyValue(i.id)}</div>
    <div class="issue"><div>
      <article class="Box">
        <div class="Box-header">${icon("book")} <strong>${i.repo ?? "Local plan"}</strong>
          <span>${verified(i) ? "Verified" : legacy(i) ? "Legacy completion" : "Proof still needed"}</span></div>
        <div class="description">
          ${open(i) && html`<p>${i.waiting_on.length ? html`First finish ${links(i.waiting_on.map(k => s.item(k)))}.` :
            i.hold || "Complete the checks below and record the result."}</p>`}
          ${engineNotes(i)}
          <pre class="markdown">${i.body}</pre>
        </div>
      </article>
      ${members.length > 0 && html`<section class="Box">
        <div class="Box-header"><h2>Sub-issues ${counter(members.length)}</h2>${progress(members)}</div>
        ${members.map(t => html`<div class="row line">${link(t)} ${badge(t)} ${late(t)}</div>`)}
      </section>`}
      <div class="timeline">
        ${i.moves.map(m => move(m))}
        ${i.tracking_moves?.map(m => move(m, true)) ?? []}
        ${i.seen && html`<article>${icon(open(i) ? "calendar" : "issue-closed")}
          ${i.evidence === "legacy" ? "Observer unrecorded" : html`<b>${actor(i.seen.by)}</b>`}
          ${open(i) ? "· Previous observation" : legacy(i) ? "· Done" : "verified this on"} ${s.when(i.seen.at)}<p>${i.seen.proof}</p></article>`}
      </div></div>
      <aside class="sidebar">
        ${section("Assignees",owners(i).map(actor).join(", "))}
        ${section("Labels",i.status === "planned" ? late(i) || "None" : html`${badge(i)} ${late(i)}`)}
        ${section("Type",i.type)}
        ${section("Projects",html`${links(parents.filter(a => a.type === "Project"))}
          <p>${confidence(i)} · ${s.dateText(i)}</p>
          ${open(i) && unmet && html`<small>Still to check · ${titleHtml(unmet)}</small>`}`)}
        ${section("Milestone",i.milestone ? link(s.item(i.milestone)) : "None")}
        ${section("Relationships",html`${relations(s,i)}<a href="#/blockers">All blockers</a>`)}
        ${section("Reviewers",i.routing["review_agent"] || "Unassigned")}
      </aside></div>`;
}

export function pages(s: Snapshot) {
  const plan = s.report.plan;
  const warnings = s.report.findings?.filter(f => f.severity === "warning") ?? [];
  const historyFiles = [...new Set(warnings.filter(f => f.rule === "history-read").map(f => f.source.file))];
  const nav = [
    ["Overview", "book"], ["Projects", "project", s.projects.length], ["Tasks", "issue-opened", s.tasks.filter(open).length],
    ["Blockers", "blocked", s.blockerCount], ["Milestones", "milestone", s.milestones.filter(open).length],
  ] as const;
  const view = (path: string, content: Raw, tab?: string) => html`<section ${tab && html`data-tab="${tab}"`} tabindex="-1" id="${path.slice(1)}" class="view">${content}</section>`;
  return html`<header>
    <div class="mast"><a class="brand" href="#/overview">TaskRock</a> / <b>${plan.id}</b>
      <span class="meta">Offline · ${s.today} · ${s.when(new Date(s.at).toISOString()).split(" · ").at(-1)} ${s.display.timeZone}</span>
      ${appearance()}</div>
    ${s.display.notice && html`<p class="time-notice">${s.display.notice}</p>`}
    ${s.report.history === "incomplete" && html`<p class="time-notice history-notice">History incomplete.${historyFiles.length > 0 && html` Could not compare: ${historyFiles.join(", ")}.`}</p>`}
    ${warnings.filter(f => f.rule !== "history-read").map(f => html`<p class="muted">${f.source.file}: ${f.message}</p>`)}
    <nav class="UnderlineNav" aria-label="Plan">${nav.map(([n,glyph,count]) => html`<a href="#/${n.toLowerCase()}">
      ${icon(glyph)} ${n} ${count !== undefined && counter(count)}</a>`)}</nav>
    </header><main>
      ${view("#/overview", html`<div class="line intro"><h1>${icon("project")} ${plan.id.replaceAll("-", " ")}</h1>
        <span>${plan.body}</span>${plan.cutoff && html`<span>${icon("milestone")} Cutoff ${s.when(plan.cutoff)}</span>`}</div>
        ${directory(s,s.tasks,"overview")}`)}
      ${view("#/projects",projects(s))}
      ${view("#/tasks",html`<h1>Tasks</h1>${directory(s,s.tasks,"tasks")}`)}
      ${view("#/milestones",milestones(s))}
      ${view("#/blockers",blockers(s))}
      ${s.report.items.map(i => view(route(i), i.type === "Project" ? projectPage(s,i) : issuePage(s,i), i.type === "Milestone" ? "milestones" : i.type === "Epic" ? "projects" : undefined))}
      <div hidden id="missing">Page not found. <a href="#/overview">Return to the overview</a></div>
    </main>`;
}
