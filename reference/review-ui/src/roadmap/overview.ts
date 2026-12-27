import { html, plural, type Raw } from "../html";
import { icon } from "../icons";
import { blankslate, progressBar } from "../ui";
import { open, outcome, owners, route, verified, type Item, type Snapshot } from "./model";
import { confidence, link, panel, status, title } from "./parts";

export const filters = new Map([
  ["late", "Late"], ["blocked", "Blocked"], ["in-work", "In work"], ["planned", "Planned"],
  ["verified", "Verified"], ["soon", "Due in 24h"], ["past", "Past cutoff"], ["unscheduled", "Unscheduled"],
  ["unproven", "Goal unproven"],
]);

function totals(s: Snapshot) {
  const count = (key: string) => s.tasks.filter(i => s.filters(i).includes(key)).length;
  const metric = (key: string, name: string, value: string | number) =>
    html`<a class="metric ${key}" href="#/tasks?state=${key}"><strong>${value}</strong>${name}</a>`;
  return html`<div class="metrics" aria-label="Task counts" role="group">
    ${metric("verified", "Tasks verified", `${count("verified")} / ${s.tasks.length}`)}
    ${Array.from(filters, ([key, label]) => key !== "verified" && (key !== "past" || !!s.report.plan.cutoff)
      && metric(key, label, count(key)))}
  </div>`;
}

function nextAction(s: Snapshot) {
  const waiting = s.tasks.find(i => open(i) && i.waiting_on.length);
  const next = s.tasks.find(i => open(i) && i.status !== "blocked" && !i.hold && !i.waiting_on.length);
  const cause = waiting?.waiting_on[0];
  let first = cause ? s.item(cause) : next;
  while (first?.waiting_on[0]) first = s.item(first.waiting_on[0]);
  const blocked = s.tasks.find(i => open(i) && i.status === "blocked");
  const focus = first ?? blocked;
  if (!focus) return blankslate(s.tasks.length ? "All tasks done" : "No tasks yet",
    s.tasks.length ? "Open a task to read its proof." : "Add a task under items/ and check the plan again.", "task");
  const delayed = waiting ?? s.tasks.find(i => i.late && i !== focus);
  const chain = waiting && delayed !== focus;
  const actionable = focus.status !== "blocked" && !focus.hold;
  return html`<section class="lead">
    <div><div class="eyebrow">${icon("roadmap", 18)}${actionable ? "Next action" : "On hold"}</div>
    <h2>${title(focus)}</h2>
    <div class="line">${status(focus)}<span>${focus.deadline ? `Due ${s.when(focus.deadline)}` : "Unscheduled"}</span></div>
    <p>${focus.hold || owners(focus).join(" · ")}</p>
    <a class="primary" href="${route(focus)}">Open ${focus.key} ${icon("arrow-right")}</a></div>
    ${delayed && delayed !== focus && html`<div class="effect">
      <div class="eyebrow">${icon(chain ? "blocked" : "clock")} ${chain ? `Waiting on ${delayed.waiting_on.join(", ")}` : "Overdue"}</div>
      <h3>${link(delayed)}</h3>
      <div class="line">${status(delayed)} ${s.when(delayed.deadline)}</div>
      <p>${outcome(delayed)}</p>
      <a class="jump" href="#/blockers">See dependencies ${icon("arrow-right")}</a>
    </div>`}
  </section>`;
}

export function milestones(s: Snapshot, items: Item[]) {
  return panel("Milestones", html`${items.length ? items.map(i => html`<article>
    <div class="line">${icon("flag")}<b>${s.when(i.deadline)}</b>${status(i)}</div>
    <h3>${link(i)}</h3><p>${outcome(i)}</p>
    <div class="line">${confidence(i)} ${i.tracks && html`<span>Tracks ${link(s.item(i.tracks))}</span>`}</div>
  </article>`) : "No milestone set."}`);
}

function days(s: Snapshot) {
  const groups = new Map<string, Item[]>([[s.today, []]]);
  for (const i of s.tasks) {
    const date = i.seen?.at ?? i.deadline;
    const day = date ? s.day(Date.parse(date)) : "";
    const group = groups.get(day) ?? [];
    group.push(i);
    groups.set(day, group);
  }
  const max = Math.max(1, ...Array.from(groups.values(), g => g.length));
  const rows = Array.from(groups).sort(([a], [b]) => (a || "Z").localeCompare(b || "Z"));
  return panel("Tasks by day", html`<p class="legend"><span>Verified by date seen</span><span>Open by deadline</span></p>
    ${rows.map(([day, items]) => {
      const n = items.filter(verified).length;
      return html`<details class="day" open><summary>${day ? s.label(day) : "Unscheduled"}${day === s.today && " · Today"}
        <span class="bar"><i style="width:${100 * n / max}%"></i><i style="width:${100 * (items.length - n) / max}%"></i></span>
        <b>${plural(items.length, "task")}</b></summary>
        ${items.map(i => html`<div class="dayrow"><time>${s.when(i.seen?.at ?? i.deadline).split(" · ").at(-1)}</time>
          ${link(i)}<div class="line">${status(i)}</div></div>`)}</details>`;
    })}`);
}

export function projects(s: Snapshot): Raw {
  return panel("Projects", html`${s.projects.length ? s.projects.map(p => {
    const tasks = s.leaves(p);
    const n = tasks.filter(verified).length;
    const next = tasks.find(open);
    const last = tasks.filter(verified).sort((a, b) => Date.parse(b.seen!.at) - Date.parse(a.seen!.at))[0];
    return html`<article class="project"><div><h3>${link(p)}</h3><small>${p.repo ?? "Local"}</small></div>
      <div><b>${n} / ${tasks.length} verified</b>${progressBar(n, tasks.length, p.title)}</div>
      <div><small>Next due</small>${next ? link(next) : "None"}</div>
      <div><small>Last verified</small>${last ? link(last) : "None yet"}</div>
      <details><summary>${plural(tasks.length, "task")}</summary>${tasks.map(i => html`<div class="line">${link(i)} ${status(i)}</div>`)}</details>
    </article>`;
  }) : "Add a project under items/ to get started."}`, html`<a href="#/projects">Browse ${icon("arrow-right")}</a>`);
}

export function overview(s: Snapshot) {
  const plan = s.report.plan;
  return html`<div class="heading intro"><div><h1>${plan.id.replaceAll("-", " ")}</h1><p>${plan.body}</p></div>
    ${plan.cutoff && html`<span class="cutoff">${icon("flag")} Cutoff ${s.when(plan.cutoff)}</span>`}</div>
    ${totals(s)}<div class="grid"><div>${nextAction(s)}</div>${milestones(s, s.milestones)}
      ${projects(s)}${days(s)}</div>`;
}
