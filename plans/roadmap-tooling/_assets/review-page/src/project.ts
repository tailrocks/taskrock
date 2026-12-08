import type { Ctx, View } from "./ctx";
import { html, join, plural, raw, type Raw } from "./html";
import { icon, type IconName } from "./icons";
import type { Issue, Project } from "./model";
import { mapData, type MapData } from "./mapdata";
import { PROJECT_STATUSES, STATUS } from "./model";
import { matcher } from "./query";
import { hrefs, withParams } from "./router";
import { avatar, blankslate, counter, dropdown, kindIcon, labelPill, pager, person, progressBar, markPill, titleHtml, typeBadge } from "./ui";

type ViewId = "table" | "board" | "roadmap" | "needs-you" | "ready";
const VIEWS: readonly { id: ViewId; label: string; icon: IconName; preset: string; portfolio: boolean; hint: string }[] = [
  { id: "table", label: "Table", icon: "table", preset: "", portfolio: true, hint: "" },
  { id: "board", label: "Board", icon: "board", preset: "", portfolio: true, hint: "" },
  { id: "roadmap", label: "Roadmap", icon: "roadmap", preset: "", portfolio: true, hint: "No dates exist yet, so the x-axis is the plan chart's dependency step: step 1 has no blockers, step N waits for a chain of N-1 tasks." },
  { id: "needs-you", label: "Needs you", icon: "person", preset: "is:owner", portfolio: false, hint: "Issues whose Agent is Owner: questions and manual work that wait for you." },
  { id: "ready", label: "Ready", icon: "check", preset: "is:ready", portfolio: false, hint: "Tasks with no blockers (step 1): they can start now." },
];
const GROUPS = [
  { id: "none", label: "None" },
  { id: "milestone", label: "Milestone" },
  { id: "repo", label: "Repo" },
  { id: "type", label: "Type" },
  { id: "agent", label: "Agent" },
] as const;
type GroupId = (typeof GROUPS)[number]["id"];
const isGroup = (v: string | null): v is GroupId => GROUPS.some((g) => g.id === v);
const KIND_RANK = { Initiative: 0, Epic: 1, Task: 2 } as const;

// Transient UI state (collapsed groups, expanded rows, "show more" counts). Not part of the URL by design.
const ui = { collapsed: new Set<string>(), open: new Set<string>(), shown: new Map<string, number>() };

export function projectAction(act: string, key: string): boolean {
  switch (act) {
    case "pj-toggle":
      if (ui.collapsed.has(key)) ui.collapsed.delete(key);
      else ui.collapsed.add(key);
      return true;
    case "pj-more":
      ui.shown.set(key, (ui.shown.get(key) ?? 25) + 50);
      return true;
    case "rm-toggle":
      if (ui.open.has(key)) ui.open.delete(key);
      else ui.open.add(key);
      return true;
    default:
      return false;
  }
}

interface Group {
  readonly key: string;
  readonly items: Issue[];
}
function groupItems(items: readonly Issue[], g: GroupId): Group[] {
  if (g === "none") return [{ key: "", items: [...items] }];
  const keyOf = (i: Issue): string => (g === "milestone" ? i.milestone : g === "repo" ? i.repoFull : g === "type" ? i.kind : (i.agent ?? "No agent (parent issues)"));
  const map = new Map<string, Issue[]>();
  for (const i of items) map.set(keyOf(i), [...(map.get(keyOf(i)) ?? []), i]);
  const out = [...map].map(([key, list]) => ({ key, items: list }));
  if (g === "repo" || g === "agent") out.sort((a, b) => (a.key === "Owner" ? -1 : b.key === "Owner" ? 1 : a.key.localeCompare(b.key)));
  if (g === "type") out.sort((a, b) => KIND_RANK[a.key as keyof typeof KIND_RANK] - KIND_RANK[b.key as keyof typeof KIND_RANK]);
  return out;
}

const parentCell = (i: Issue): Raw => (i.parent ? html`<a class="muted-link" href="${hrefs.issue(i.parent)}" title="${i.parent.title}">${titleHtml(i.parent.title)}</a>` : html`<span class="muted">—</span>`);
const dash = (v: string | null): Raw => (v === null ? html`<span class="muted">—</span>` : html`${v}`);

interface Col {
  readonly label: string;
  readonly cls: string;
  readonly cell: (i: Issue) => Raw;
}
function columns(ctx: Ctx, p: Project, view: ViewId): Col[] {
  const D = mapData(ctx);
  const title: Col = {
    label: "Title",
    cls: "c-title",
    cell: (i) => html`<span class="t-ico">${kindIcon(i.kind)}</span><a class="row-link" href="${hrefs.issue(i)}">${titleHtml(i.title)}</a><span class="muted num">#${i.number}</span><span class="rv-slot" data-for="${i.id}">${markPill(ctx.reviews, i.id)}</span>`,
  };
  const status: Col = { label: "Status", cls: "c-status", cell: () => html`<span class="status-chip"><span class="status-dot"></span>${STATUS}</span>` };
  const milestone: Col = { label: "Milestone", cls: "c-ms", cell: (i) => html`<a class="muted-link" href="${hrefs.milestone(ctx.model.milestoneOf(i))}">${i.milestone}</a>` };
  const repo: Col = { label: "Repo", cls: "c-repo", cell: (i) => html`<a class="muted-link" href="${hrefs.issues({ org: i.org, name: i.repoName })}" title="${i.repoFull}">${i.repoName}</a>` };
  if (p.kind === "portfolio") {
    return [
      title,
      status,
      milestone,
      { label: "Epics", cls: "c-prog", cell: (i) => html`${progressBar(0, i.children.length, "Epic progress: 0% complete", "slim")}<span class="muted sm">0 / ${i.children.length} epics</span>` },
      { label: "Tasks", cls: "c-n", cell: (i) => html`${plural(i.taskCount, "task")}` },
      { label: "Steps", cls: "c-n", cell: (i) => { const s = D.span(i); return html`${s ? (s[0] === s[1] ? `${s[0]}` : `${s[0]} to ${s[1]}`) : "—"}`; } },
      repo,
    ];
  }
  if (view === "needs-you") {
    return [title, status, milestone, { label: "Blocks", cls: "c-n", cell: (i) => html`${i.blocking.length ? plural(i.blocking.length, "issue") : html`<span class="muted">—</span>`}` }, { label: "Parent", cls: "c-parent", cell: parentCell }, repo];
  }
  return [
    title,
    { label: "Type", cls: "c-type", cell: (i) => typeBadge(i.kind) },
    repo,
    status,
    { label: "Agent", cls: "c-agent", cell: (i) => (i.agent ? person(i.agent, 18) : html`<span class="muted">—</span>`) },
    { label: "Model", cls: "c-model", cell: (i) => dash(i.model) },
    milestone,
    { label: "Parent", cls: "c-parent", cell: parentCell },
  ];
}

function tableView(ctx: Ctx, p: Project, view: ViewId, items: Issue[], params: URLSearchParams, group: GroupId): Raw {
  const cols = columns(ctx, p, view);
  const base = hrefs.project(p);
  const head = html`<thead><tr><th class="c-idx" scope="col"><span class="visually-hidden">Row</span></th>${cols.map((c) => html`<th scope="col" class="${c.cls}">${c.label}</th>`)}</tr></thead>`;
  const row = (i: Issue, n: number): Raw => html`<tr class="row" data-issue="${i.id}"><td class="c-idx">${n}</td>${cols.map((c) => html`<td class="${c.cls}">${c.cell(i)}</td>`)}</tr>`;
  if (items.length === 0) return blankslate("No items match this view", "Clear the filter to see everything in the project.", "table");
  if (group === "none") {
    const pages = Math.max(1, Math.ceil(items.length / 50));
    const page = Math.min(pages, Math.max(1, Number(params.get("page")) || 1));
    const start = (page - 1) * 50;
    return html`<div class="table-wrap"><table class="ptable">${head}<tbody>${join(items.slice(start, start + 50).map((i, n) => row(i, start + n + 1)))}</tbody></table></div>
      ${pager(page, pages, (n) => withParams(base, { page: n === 1 ? null : String(n) }, params))}`;
  }
  const body = groupItems(items, group).map((g) => {
    const key = `${p.org}/${p.number}/${view}/${group}/${g.key}`;
    const closed = ui.collapsed.has(key);
    const limit = ui.shown.get(key) ?? 25;
    const rows = closed ? [] : g.items.slice(0, limit);
    const more = g.items.length - rows.length;
    return html`<tbody class="grp"><tr class="grp-head"><th colspan="${cols.length + 1}" scope="colgroup"><button type="button" class="grp-btn" data-act="pj-toggle" data-key="${key}" aria-expanded="${closed ? "false" : "true"}">${icon(closed ? "chevron-right" : "chevron-down", 14)}<strong>${g.key}</strong>${counter(g.items.length)}</button></th></tr>
      ${join(rows.map((i, n) => row(i, n + 1)))}
      ${!closed && more > 0 ? html`<tr class="grp-more"><td colspan="${cols.length + 1}"><button type="button" class="btn sm" data-act="pj-more" data-key="${key}">Show ${Math.min(50, more)} more of ${more} remaining</button></td></tr>` : ""}</tbody>`;
  });
  return html`<div class="table-wrap"><table class="ptable">${head}${join(body)}</table></div>`;
}

function card(ctx: Ctx, i: Issue, lane: boolean): Raw {
  return html`<article class="card" data-issue="${i.id}"><div class="card-meta"><span>${i.repoFull}#${i.number}</span><span class="rv-slot" data-for="${i.id}">${markPill(ctx.reviews, i.id)}</span></div>
    <a class="card-title row-link" href="${hrefs.issue(i)}"><span class="t-ico">${kindIcon(i.kind, 14)}</span>${titleHtml(i.title)}</a>
    <div class="card-foot"><span class="labels">${lane ? "" : labelPill({ name: i.milestone, kind: "plan", hue: i.labels[0]?.hue ?? 210 })}</span>${avatar(i.agent, 18)}</div></article>`;
}

function boardView(ctx: Ctx, p: Project, items: Issue[], params: URLSearchParams): Raw {
  const laneId = params.get("lane");
  const lane: GroupId = isGroup(laneId) && laneId !== "type" ? laneId : "none";
  const columnsOf = (key: string, list: Issue[], lanes: boolean): Raw =>
    html`<div class="board">${PROJECT_STATUSES.map((st) => {
      const mine = list.filter(() => STATUS === st);
      const k = `${p.org}/${p.number}/board/${lane}/${key}/${st}`;
      const limit = ui.shown.get(k) ?? 25;
      const more = mine.length - limit;
      return html`<section class="col" aria-label="${st}"><header class="col-head"><span class="status-dot s-${st.toLowerCase().replace(" ", "-")}"></span><strong>${st}</strong>${counter(mine.length)}</header>
        <div class="col-cards">${mine.length === 0 ? html`<p class="muted sm empty">No items</p>` : join(mine.slice(0, limit).map((i) => card(ctx, i, lanes)))}${more > 0 ? html`<button type="button" class="btn sm" data-act="pj-more" data-key="${k}">Show 50 more of ${more}</button>` : ""}</div></section>`;
    })}</div>`;
  if (items.length === 0) return blankslate("No items match this view", "Clear the filter to see everything in the project.", "board");
  if (lane === "none") return columnsOf("all", items, false);
  return html`${groupItems(items, lane).map((g) => {
    const key = `${p.org}/${p.number}/lane/${lane}/${g.key}`;
    const closed = ui.collapsed.has(key);
    return html`<section class="lane"><button type="button" class="grp-btn lane-head" data-act="pj-toggle" data-key="${key}" aria-expanded="${closed ? "false" : "true"}">${icon(closed ? "chevron-right" : "chevron-down", 14)}<strong>${g.key}</strong>${counter(g.items.length)}</button>${closed ? "" : columnsOf(g.key, g.items, true)}</section>`;
  })}`;
}

// ---- roadmap: waves from a topological sort stand in for dates
interface RNode {
  readonly key: string;
  readonly label: Raw;
  readonly issue: Issue | null;
  readonly leaves: readonly Issue[];
  readonly kids: readonly RNode[];
}
const leavesOf = (i: Issue): Issue[] => (i.children.length === 0 ? [i] : i.children.flatMap(leavesOf));

function taskNode(i: Issue): RNode {
  return { key: `t:${i.id}`, label: html`<a class="row-link" href="${hrefs.issue(i)}">${titleHtml(i.title)}</a>`, issue: i, leaves: [i], kids: [] };
}
function epicNodes(tasks: readonly Issue[]): RNode[] {
  const by = new Map<string, Issue[]>();
  for (const t of tasks) by.set(t.parent?.id ?? "", [...(by.get(t.parent?.id ?? "") ?? []), t]);
  return [...by].map(([pid, list]) => {
    const epic = list[0]?.parent ?? null;
    return { key: `e:${pid}`, label: epic ? html`<a class="row-link" href="${hrefs.issue(epic)}">${titleHtml(epic.title)}</a>` : html`No epic`, issue: epic, leaves: list, kids: list.map(taskNode) };
  });
}
function roadNodes(p: Project, items: readonly Issue[], group: GroupId | "epic"): RNode[] {
  if (p.kind === "portfolio") {
    return items.filter((i) => i.kind === "Initiative").map((init) => ({
      key: `i:${init.id}`,
      label: html`<a class="row-link" href="${hrefs.issue(init)}">${titleHtml(init.title)}</a>`,
      issue: init,
      leaves: leavesOf(init),
      kids: init.children.map((e) => ({ key: `e:${e.id}`, label: html`<a class="row-link" href="${hrefs.issue(e)}">${titleHtml(e.title)}</a>`, issue: e, leaves: leavesOf(e), kids: e.children.map(taskNode) })),
    }));
  }
  const tasks = items.filter((i) => i.kind === "Task");
  if (group === "epic") return epicNodes(tasks);
  const g = group === "none" || group === "type" ? "milestone" : group;
  return groupItems(tasks, g).map((grp) => ({ key: `g:${g}:${grp.key}`, label: html`<strong>${grp.key}</strong>`, issue: null, leaves: grp.items, kids: g === "milestone" ? epicNodes(grp.items) : grp.items.map(taskNode) }));
}

function roadmapView(D: MapData, p: Project, items: Issue[], group: GroupId | "epic"): Raw {
  const nodes = roadNodes(p, items, group);
  const lo1 = (i: Issue): number => D.span(i)?.[0] ?? 1;
  const hi1 = (i: Issue): number => D.span(i)?.[1] ?? 1;
  if (nodes.length === 0) return blankslate("Nothing to plot", "No tasks match this view.", "roadmap");
  const W = Math.max(1, ...nodes.flatMap((n) => n.leaves.map(hi1)));
  const axis = html`<div class="rm-row rm-axis"><div class="rm-label">Step</div><div class="rm-track" style="--W:${W}">${Array.from({ length: W }, (_, n) => html`<span class="rm-wave" style="grid-column:${n + 1}" title="Step ${n + 1}">${n + 1}</span>`)}</div></div>`;
  const render = (n: RNode, depth: number, single: boolean): Raw => {
    const open = n.kids.length > 0 && (ui.open.has(n.key) || (single && depth === 0));
    const counts = new Map<number, number>();
    for (const l of n.leaves) counts.set(lo1(l), (counts.get(lo1(l)) ?? 0) + 1);
    const lo = Math.min(...n.leaves.map(lo1));
    const hi = Math.max(...n.leaves.map(hi1));
    const leaf = n.kids.length === 0 && n.issue !== null && n.issue.kind === "Task";
    const maxC = Math.max(...counts.values());
    const track = leaf
      ? html`<span class="rm-task" style="grid-column:${lo}" title="Step ${lo}${n.issue && n.issue.blockedBy.length ? `, blocked by ${n.issue.blockedBy.map((b) => b.key).join(", ")}` : ", no blockers"}">${n.issue?.key}</span>`
      : html`<span class="rm-bar" style="grid-column:${lo} / ${hi + 1}"></span>${[...counts].map(([w, c]) => html`<span class="rm-count" style="grid-column:${w};--a:${(0.25 + (0.75 * c) / maxC).toFixed(2)}" title="${plural(c, "task")} in step ${w}">${c}</span>`)}`;
    const toggle = n.kids.length ? html`<button type="button" class="tgl" data-act="rm-toggle" data-key="${n.key}" aria-expanded="${open ? "true" : "false"}" aria-label="${open ? "Collapse" : "Expand"} row">${icon(open ? "chevron-down" : "chevron-right", 14)}</button>` : html`<span class="tgl"></span>`;
    return html`<div class="rm-row depth-${depth}"><div class="rm-label" style="--d:${depth}">${toggle}${n.issue ? kindIcon(n.issue.kind, 14) : ""}<span class="rm-text">${n.label}</span>${leaf ? "" : html`<span class="muted sm">${plural(n.leaves.length, "task")}</span>`}</div><div class="rm-track" style="--W:${W}">${track}</div></div>${open ? join(n.kids.map((k) => render(k, depth + 1, false))) : ""}`;
  };
  return html`<div class="rm-scroll" role="region" aria-label="Roadmap timeline, scrollable" tabindex="0"><div class="rm" style="--W:${W}">${axis}${join(nodes.map((n) => render(n, 0, nodes.length === 1)))}</div></div>`;
}

export function projectView(ctx: Ctx, p: Project, params: URLSearchParams): View {
  const available = VIEWS.filter((v) => v.portfolio || p.kind === "delivery");
  const cur = available.find((v) => v.id === params.get("view")) ?? available[0];
  if (!cur) throw new Error("no project views");
  const userQ = (params.get("q") ?? "").trim();
  const preset = matcher(cur.preset, ctx.match);
  const user = matcher(userQ, ctx.match);
  const items = p.issues.filter((i) => preset(i) && user(i)).sort((a, b) => a.order - b.order);
  const path = hrefs.project(p);
  const tab = (v: (typeof VIEWS)[number]): Raw => {
    const n = p.issues.filter(matcher(v.preset, ctx.match)).length;
    return html`<a href="${withParams(path, { view: v.id === "table" ? null : v.id, page: null, group: null, lane: null }, params)}" ${v.id === cur.id ? html`aria-current="page"` : ""}>${icon(v.icon)}${v.label}${counter(n)}</a>`;
  };
  const groupParam = params.get("group");
  const defaultGroup: GroupId = cur.id === "table" || cur.id === "needs-you" || cur.id === "ready" ? "milestone" : "none";
  const group: GroupId = isGroup(groupParam) ? groupParam : defaultGroup;
  const rGroupParam = params.get("group");
  const rGroup: GroupId | "epic" = rGroupParam === "epic" ? "epic" : isGroup(rGroupParam) && rGroupParam !== "none" ? rGroupParam : "milestone";
  const pick = (key: string, id: string, def: string): string => withParams(path, { [key]: id === def ? null : id, page: null }, params);
  const groupMenu = cur.id === "board"
    ? dropdown(`Swimlanes: ${GROUPS.find((g) => g.id === (params.get("lane") ?? "none"))?.label ?? "None"}`, GROUPS.filter((g) => g.id !== "type").map((g) => ({ href: pick("lane", g.id, "none"), text: g.id === "none" ? "No swimlanes" : `Group by ${g.label.toLowerCase()}`, selected: (params.get("lane") ?? "none") === g.id })))
    : cur.id === "roadmap"
      ? p.kind === "portfolio"
        ? raw("")
        : dropdown(`Group: ${rGroup === "epic" ? "Epic" : (GROUPS.find((g) => g.id === rGroup)?.label ?? "Milestone")}`, [...GROUPS.filter((g) => g.id === "milestone" || g.id === "repo" || g.id === "agent").map((g) => ({ id: g.id as string, label: g.label })), { id: "epic", label: "Epic" }].map((g) => ({ href: pick("group", g.id, "milestone"), text: `Group by ${g.label.toLowerCase()}`, selected: rGroup === g.id })))
      : dropdown(`Group by: ${GROUPS.find((g) => g.id === group)?.label ?? "None"}`, GROUPS.map((g) => ({ href: pick("group", g.id, defaultGroup), text: g.id === "none" ? "No grouping" : g.label, selected: group === g.id })));
  const content = cur.id === "board" ? boardView(ctx, p, items, params) : cur.id === "roadmap" ? roadmapView(mapData(ctx), p, items, rGroup) : tableView(ctx, p, cur.id, items, params, group);
  return {
    title: `${p.title} · ${p.org} projects`,
    body: html`<div class="project-bar"><div class="container wide"><nav class="crumbs" aria-label="Breadcrumb"><a href="${hrefs.org(p.org)}">${p.org}</a><span class="sep">/</span><a href="${hrefs.projects(p.org)}">Projects</a></nav><h1 class="proj-h">${icon("project", 18)}<span>${p.title}</span><span class="muted">#${p.number}</span></h1><p class="muted">${p.description}</p>
        <nav class="underline-nav" aria-label="Project views">${VIEWS.filter((v) => v.portfolio || p.kind === "delivery").map(tab)}</nav></div></div>
      <div class="container wide page-body">
        <div class="proj-tools"><form class="filter-bar" role="search" data-act="query-form" data-base="${path}" data-keep="${params.toString()}"><label class="visually-hidden" for="proj-q">Filter items</label><div class="query-box">${icon("search", 16)}<input id="proj-q" name="q" type="search" value="${userQ}" spellcheck="false" autocomplete="off" placeholder="Filter by keyword or by field: milestone:&quot;Plan 01 Atlas&quot; -is:owner repo:platform"></div></form>${groupMenu}<span class="muted sm">${plural(items.length, "item")}</span></div>
        ${cur.hint ? html`<p class="view-hint muted">${icon("clock", 14)}${cur.hint}</p>` : ""}
        ${content}</div>`,
  };
}
