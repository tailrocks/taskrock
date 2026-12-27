import { html, plural } from "../html";
import { actor, legacy, open, outcome, owners, repos, route, type Item, type Snapshot } from "./model";
import { filters, nextAction, slices } from "./overview";
import { badge, confidence, counter, late, link, links, progress, relations, select, stateIcon, title } from "./parts";
import { icon } from "./primer";

function entry(s: Snapshot, i: Item) {
  const waiting = i.waiting_on.map(k => s.item(k));
  const date = i.seen?.at ?? i.deadline;
  return html`<article class="entry" data-key="${i.key}" data-name="${i.id} ${i.title}" data-state="${s.filters(i).join(" ")}"
    data-owner="${JSON.stringify(owners(i))}" data-org="${JSON.stringify(orgs(i))}" data-status="${i.status}"
    data-epic="${s.ancestors(i).map(a => a.key).join(" ")}" data-assignee="${owners(i).map(actor).join(", ")}"
    data-steps="Step ${(s.steps.get(i.id) ?? 0) + 1}" data-date="${date ? s.day(Date.parse(date)) : "Unscheduled"}"
    data-repo="${i.repo ?? "Local"}" data-offset="${s.dayOffset(i) ?? ""}">
    <div class="card-key">${stateIcon(i)} ${i.repo ?? "Local"} #${i.key}</div>
    <div class="name">${stateIcon(i)} <div><h3>${link(i)}</h3> ${late(i)}
      <span class="key">#${i.key}</span>
      <span class="sub"><span class="repo">${i.repo ?? "Local"}${i.milestone && " · "}</span>${i.milestone && html` ${icon("milestone")} ${link(s.item(i.milestone))}`}</span>
    </div></div>
    <div class="needs" data-empty="${String(!waiting.length && !i.hold)}">${waiting.length ? html`<span>Blocked by </span>${links(waiting)}` : i.hold || "—"}</div>
    <div class="assignee">${owners(i).map(actor).join(", ")}</div>
    <div class="due">${icon("calendar")} ${i.seen ? "Done " + s.when(i.seen.at) : s.when(i.deadline)}</div>
    <div class="status">${badge(i)}</div>
    <div class="track"><span>${open(i) ? "Due" : "Done"} ${s.when(date)}</span></div>
    <button class="interactive plain" data-select="${i.key}" aria-label="Details of ${i.title}" title="Details">${icon("sidebar-expand")}</button>
  </article>`;
}

const orgs = (i: Item) => repos(i).map(r => r.split("/")[0] ?? "");

function controls(tasks: Item[]) {
  const options = (values: string[]) => new Map(values.sort((a, b) => a.localeCompare(b, "en")).map(v => [v, v]));
  const choices = new Map(filters);
  const old = tasks.filter(legacy).length;
  if (old) choices.set("legacy", `Legacy completions (${old})`);
  const assignees = options(tasks.flatMap(owners));
  for (const key of assignees.keys()) assignees.set(key, actor(key));
  return html`<form class="interactive line" role="search"><label>${icon("search")}<input class="form-control" type="search" name="q"
    placeholder="Filter by title or key" aria-label="Task key or title" aria-keyshortcuts="/"></label>
    ${select("state", "All states", choices)}${select("owner", "Assignees", assignees)}
    ${select("org", "Organizations", options(tasks.flatMap(orgs)))}
    ${select("by", "Group by", new Map([["status", "Status"], ["date", "Date"], ["repo", "Repository"], ["assignee", "Assignee"], ["steps", "Step"]]))}
    <button class="btn" type="reset">Clear filters</button></form>`;
}

function roadmapAxis(s: Snapshot, tasks: Item[], project?: Item) {
  const goals = s.milestones.filter(i => !project || i.parent === project.key || tasks.some(t => t.milestone === i.key || i.tracks === t.key));
  const cutoff = s.offset(s.report.plan.cutoff);
  const offsets = [0,cutoff ?? 0,...[...tasks,...goals].flatMap(i => s.dayOffset(i) ?? [])];
  const start = Math.min(...offsets);
  const end = Math.max(...offsets);
  const span = end - start;
  const step = span <= 120 ? 1 : 7 * Math.ceil(span / (7 * 512));
  const first = Math.floor(start / step);
  const days = Array.from({length:Math.floor(end / step) - first + 1}, (_, n) => (first + n) * step);
  const markers = (day: number) => {
    const inside = (offset: number | null) => offset !== null && offset >= day && offset < day + step;
    const group = goals.filter(i => inside(s.dayOffset(i)));
    return html`${inside(cutoff) && html`<strong>Cutoff ${s.dateLabel(cutoff!)}</strong>`}
      ${group.length === 1 && html`<div>${icon("milestone")} ${link(group[0]!)}</div>`}
      ${group.length > 1 && html`<details><summary>${plural(group.length, "milestone")}</summary>
        ${group.map(i => html`<div>${link(i)}</div>`)}
      </details>`}`;
  };
  return html`<div class="axis"><b>Title</b><div>${days.map(day => html`<span data-day="${day}">
    ${day === 0 ? "Today" : s.dateLabel(day)}${step > 1 && " – " + s.dateLabel(day + step - 1)}
    ${markers(day)}
  </span>`)}<span>Unscheduled</span></div></div>`;
}

export function directory(s: Snapshot, tasks: Item[], kind: "overview" | "project" | "tasks", project?: Item) {
  const path = project ? route(project) : `#/${kind}`;
  const epics = project ? s.report.items.filter(i => i.type === "Epic" && s.ancestors(i).includes(project)) : [];
  const active = tasks.filter(open).length;
  const initial = kind === "tasks" ? "open" : kind === "overview"
    ? tasks.find(i => i.status === "blocked")?.status ?? tasks.find(open)?.status ?? "done" : "";
  const views = [["table","table","Table"],["board","project","Board"],["roadmap","project-roadmap","Roadmap"]];
  return html`<div class="directory ${kind}" data-initial="${initial}">
    ${kind !== "tasks" && html`<div class="layouts line">
      ${views.map(([value,glyph,label]) => html`<a data-layout="${value}" href="${path}?layout=${value}">${icon(glyph!)} ${label}</a>`)}
    </div>`}
    <div class="workspace">
    ${kind === "overview" && slices(s,tasks,path)}
    ${epics.length > 0 && html`<aside class="tree"><h2>Sub-issues</h2>
      <a data-epic-filter="" href="${path}">All tasks ${counter(tasks.length)}</a>
      ${epics.map(i => html`<a data-epic-filter="${i.key}" href="${path}?epic=${i.key}">${title(i)} ${counter(s.leaves(i).length)}</a>
        <small><a href="${route(i)}">View epic #${i.key}</a> · ${confidence(i)}</small>`)}
    </aside>`}
    <div class="results">
      ${kind === "overview" && nextAction(s)}
      ${controls(tasks)}
      <div class="line counts">
        <a data-filter="open" href="${path}?state=open">Open ${counter(active)}</a>
        <a data-filter="done" href="${path}?state=done">Closed ${counter(tasks.length-active)}</a>
        <span aria-live="polite">${plural(tasks.length,"task")}</span>
      </div>
      <div class="canvas">
        <div class="columns"><span>${icon("issue-opened")} Title</span><span>${icon("blocked")} Blocked by</span>
          <span>${icon("person")} Assignees</span><span>${icon("calendar")} Deadline</span><span>Status</span><span></span></div>
        ${kind !== "tasks" && roadmapAxis(s,tasks,project)}
        <div class="rows">${tasks.map(i => entry(s,i))}</div>
      </div>
      <div class="empty" hidden>No matching tasks. <a class="all-matches" hidden></a></div>
      <div class="pagination line"></div>
    </div></div>
    <dialog class="inspector" aria-label="Task details">
      <button class="btn close" aria-label="Close details">${icon("x")}</button>
      ${tasks.map(i => html`<article data-info="${i.key}" hidden><h2>${link(i)} <span class="key">#${i.key}</span></h2>
        ${badge(i)} ${late(i)}<p>${outcome(i)}</p>${relations(s,i)}</article>`)}
    </dialog>
  </div>`;
}

export function projectPage(s: Snapshot, p: Item) {
  const tasks = s.leaves(p);
  const risks = tasks.filter(i => open(i) && (i.late || i.status === "blocked" || i.confidence !== "on-schedule"));
  const goals = s.milestones.filter(m => m.parent === p.key || tasks.some(t => t.milestone === m.key || m.tracks === t.key));
  const nearest = goals.find(open) ?? goals[0];
  const rest = goals.filter(m => m !== nearest);
  return html`<a href="#/projects">Projects</a><h1>${title(p)} <span class="key">#${p.key}</span></h1>
    <div class="line project-meta">${badge(p)} <strong>${risks.length ? "At risk" : confidence(p)}</strong>
      ${outcome(p)} ${progress(tasks)}
      ${nearest && html`<span>${icon("milestone")} ${link(nearest)}</span>`}
      ${rest.length > 0 && html`<details><summary>${rest.length} more</summary>
        ${rest.map(i => html`<p>${link(i)}</p>`)}
      </details>`}</div>
    <details><summary>Project notes and checks ${counter(risks.length)} at risk</summary>
      <pre class="markdown">${p.body}</pre>${relations(s,p)}
      ${risks.map(i => html`<div class="line">${link(i)} ${badge(i)} ${late(i)} ${confidence(i)}</div>`)}
    </details>${directory(s,tasks,"project",p)}`;
}
