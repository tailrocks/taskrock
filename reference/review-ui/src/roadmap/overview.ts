import { html, plural } from "../html";
import { atRisk, instant, open, outcome, route, states, verified, type Item, type Snapshot } from "./model";
import { badge, confidence, counter, late, lateDeadline, link, progress, relations, stateIcon } from "./parts";
import { icon } from "./primer";

export const filters = new Map([
  ["open", "Open"], ...Object.entries(states), ["late", "Late"], ["tomorrow", "Due tomorrow"],
  ["soon", "Due in 24h"], ["week", "Due in 7 days"], ["past", "Past cutoff"],
  ["unscheduled", "Unscheduled"], ["verified", "Verified"], ["unproven", "No proof yet"],
]);

export function slices(s: Snapshot, tasks: Item[], path: string) {
  const view = (key: string) => html`<a data-filter="${key}" href="${path}?state=${key}">
    <span class="dot ${key}"></span>${filters.get(key)} ${counter(tasks.filter(i => s.filters(i).includes(key)).length)}</a>`;
  return html`<aside class="slices">
    <h2>Slice by <strong>Status</strong> ${counter(tasks.length)}</h2>
    <div>${Object.keys(states).map(view)}</div>
    <h2>Views</h2><div>${["late","tomorrow","soon","week","unscheduled", ...(s.report.plan.cutoff ? ["past"] : [])].map(view)}</div>
  </aside>`;
}

export function nextAction(s: Snapshot) {
  const active = (i: Item) => open(i) && i.status !== "blocked" && !i.hold && !i.waiting_on.length;
  const ranked = s.blockers(s.tasks);
  const top = ranked.find(([i]) => active(i));
  const first = top?.[0] ?? s.tasks.find(active) ?? ranked[0]?.[0] ?? s.tasks.find(open);
  const lateTask = s.tasks.find(i => i.late);
  return html`<div class="next">
    ${first ? html`<div>${stateIcon(first)} <b>${active(first) ? "Next" : "On hold"}</b> ${link(first)}
      ${top && html`<a href="#/blockers">Blocks ${plural(top[1].size, "task")}</a>`}
      <span>${s.when(first.deadline)}</span></div>` :
      s.tasks.length ? "All tasks done" : "Add a task under items/ and check the plan again."}
    ${lateTask && html`<div><span class="IssueLabel late">Late · ${s.tasks.filter(i => i.late).length}</span> ${link(lateTask)} <span>${s.when(lateTask.deadline)}</span></div>`}
  </div>`;
}

export function milestones(s: Snapshot) {
  const active = s.milestones.filter(open);
  const overdue = active.filter(i => i.late);
  const entries = (items: Item[]) => items.map(i => html`<article class="milestone row" data-late="${String(i.late)}">
    <div><h2>${link(i)} ${late(i)}</h2><div class="muted">${icon("calendar")} ${s.when(i.deadline)} · ${confidence(i)}</div>
    ${outcome(i).replace(/\.$/,"") !== i.title && html`<p>${outcome(i)}</p>`}${i.tracks && html`Tracks ${link(s.item(i.tracks))}`}</div>
    ${progress(s.tasks.filter(t => t.milestone === i.key))}</article>`);
  return html`<h1>Milestones</h1><div class="Box">
    <div class="Box-header"><a data-scope="open" href="#/milestones">Open ${counter(active.length)}</a>
    <a data-scope="done" href="#/milestones?state=done">Closed ${counter(s.milestones.length - active.length)}</a>
    <a data-scope="late" href="#/milestones?state=late">Late ${counter(overdue.length)}</a></div>
    <div data-list="open">${entries(active)}</div>
    <div data-list="done">${entries(s.milestones.filter(i => !open(i)))}</div>
    <p class="empty" hidden>No milestones in this view.</p></div>`;
}

export function projects(s: Snapshot) {
  const epics = s.report.items.filter(i => i.type === "Epic" && !s.ancestors(i).some(a => a.type === "Project"));
  return html`<h1>Projects</h1><div class="Box"><div class="Box-header">${icon("project")} ${plural(s.projects.length,"project")}</div>
    ${s.projects.length ? s.projects.map(p => {
      const tasks = s.leaves(p);
      const next = tasks.find(open);
      const last = tasks.filter(verified).sort((a, b) => instant(b.seen!.at) - instant(a.seen!.at))[0];
      return html`<article class="project row"><div><h2>${link(p)}</h2>
        <span class="muted">${p.repo ?? "Local"} · ${tasks.some(atRisk) ? "At risk" : confidence(p)}</span> ${lateDeadline(s,p)}</div>
        ${progress(tasks)}
        <div><small>Next due</small>${next ? link(next) : "None"}</div>
        <div><small>Last verified</small>${last ? link(last) : "None yet"}</div>
        <details><summary>${plural(tasks.length, "task")}</summary>${tasks.map(i => html`<p>${link(i)} ${badge(i)}</p>`)}</details>
      </article>`;
    }) : html`<p class="empty">Add a project under items/ to get started.</p>`}</div>
    ${epics.length > 0 && html`<section class="Box">
      <div class="Box-header"><h2>Epics without a project ${counter(epics.length)}</h2></div>
      ${epics.map(i => html`<div class="row line">${stateIcon(i)} ${link(i)} <span class="key">#${i.key}</span> ${badge(i)} ${late(i)}</div>`)}
    </section>`}`;
}

export function blockers(s: Snapshot) {
  const ranked = s.blockers(s.tasks);
  const held = s.held;
  const other = s.report.items.filter(i => i.type !== "Task" && (i.status === "blocked" || i.waiting_on.length));
  const row = (i: Item, waiting?: Set<Item>) => html`<article class="row">
    <div class="line">${stateIcon(i)} <h2>${link(i)}</h2> ${waiting && html`<span class="IssueLabel blocked">Blocks ${waiting.size}</span>`} ${late(i)}</div>
    <div class="muted">#${i.key} · ${i.repo ?? "Local"} · ${s.when(i.deadline)}</div>
    ${waiting ? html`<details><summary>Show waiting tasks</summary>${[...waiting].map(task => html`<div class="waiting">${stateIcon(task)} ${link(task)}</div>`)}</details>` : relations(s,i)}
  </article>`;
  return html`<h1>Blockers</h1><div class="Box"><div class="Box-header">
    <strong>Blocking ${counter(ranked.length)}</strong>
    <a href="#/tasks?state=blocked">Blocked tasks ${counter(s.tasks.filter(i=>i.status==="blocked").length)}</a></div>
    ${ranked.length ? ranked.map(([i, waiting]) => row(i, waiting)) : html`<p class="empty">No tasks are waiting on prerequisites.</p>`}
    ${held.length > 0 && html`<div class="Box-header">On hold</div>${held.map(i => row(i))}`}
    ${other.length > 0 && html`<details class="row"><summary>Other blocked items ${counter(other.length)}</summary>
      ${other.map(i => html`<p><a href="${route(i)}">${i.title}</a> · ${i.type}</p>${relations(s,i)}`)}</details>`}
    </div>`;
}
