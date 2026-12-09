import type { Ctx } from "./ctx";
import { esc, html, join, plural, raw, type Raw } from "./html";
import { icon } from "./icons";
import { dayAt, dayText, MONTHS, parseDay, partMilestone } from "./dates";
import { ageText } from "./facts";
import { isOwner, mapData, prepOf, type MapData, type Prep, type Steps } from "./mapdata";
import type { Issue } from "./model";
import { advanced } from "./mode";
import { hrefs } from "./router";
import { partOf, storyOf, type Story } from "./story";
import { titleHtml } from "./ui";
import { layoutOf, marksFor, MARK_GLYPH, MARK_WORD, neighboursOf, optsOf, rowName, sectionOpen, sections, timelineOf, type Layout, type Line, type Mark, type Marking, type Naming, type Opts, type Row, type Section, type Timeline } from "./plan-model";

// The plan as a Gantt chart without dates (#/plan), drawn. The x-axis is the dependency step (mapdata.ts owns it): bars that
// overlap can run in parallel. Selecting a bar marks what it waits for and what it unlocks. Rows carry only their identity (data-id);
// plan-events.ts patches the page in place and builds every address from the current URL when an action runs.

/** What changes while the page is open: the options in the address, the rows they draw, the selection's marks and the rows in the page. */
export interface PlanState {
  o: Opts;
  lay: Layout;
  M: Marking;
  /** Only the rows in view are in the page (a window over the rows): every action costs about as much as one screen. */
  win: { s: number; e: number };
}
/** What does not change while the page is open, and the state that does. */
export interface Plan {
  readonly ctx: Ctx;
  readonly D: MapData;
  readonly S: Steps;
  readonly adv: boolean;
  readonly story: Story;
  readonly secs: readonly Section[];
  readonly tl: Timeline;
  readonly chainIds: ReadonlySet<string>;
  /** The rows the longest path runs through, as the first draw found them: the View menu's hint does not follow later changes of the rows. */
  readonly chainRows: readonly string[];
  readonly st: PlanState;
}

export const namingOf = (story: Story): Naming => ({ nameOf: (w) => partOf(story, w).name, areas: story.areas });

export function planOf(ctx: Ctx, params: URLSearchParams): Plan {
  const D = mapData(ctx);
  const adv = advanced();
  const o = optsOf(params, adv);
  const story = storyOf(ctx);
  const secs = sections(D, namingOf(story), o.by);
  const lay = layoutOf(D, secs, o, adv);
  const selIndex = o.sel ? lay.rows.findIndex((r) => r.id === o.sel) : -1;
  const start = Math.max(0, selIndex - 15);
  const st: PlanState = { o, lay, M: marksFor(D, lay, o.sel), win: { s: start, e: Math.min(lay.rows.length, start + 60) } };
  const chainRows = [...new Set(D.steps.chain.flatMap((t) => {
    const r = lay.owner.get(t.id);
    return r ? [rowName(r)] : [];
  }))];
  return { ctx, D, S: D.steps, adv, story, secs, tl: timelineOf(ctx, D.steps, o, adv), chainIds: new Set(D.steps.chain.map((t) => t.id)), chainRows, st };
}

const prepText = (p: Prep, story: Story): string => {
  const names = p.after.map((w) => partOf(story, w).name);
  return `Preparation (${plural(p.prep, "task")}) can start early. The move itself starts at step ${p.start}, after the work it waits for in ${names.slice(0, -1).join(", ")}${names.length > 1 ? " and " : ""}${names.at(-1) ?? ""}.`;
};
const prepFor = (P: Plan, r: Row): Prep | null => (r.section.wave && r.level === 0 ? prepOf(P.D, r.section.wave, partOf(P.story, r.section.wave).waitsFor) : null);

// ---- rows
const desc = (P: Plan, r: Row, mark: Mark): string => {
  const { tl } = P;
  const [a, b] = tl.span(r.tasks);
  const you = r.tasks.filter(isOwner).length;
  const p = prepFor(P, r);
  return `${rowName(r)}: ${tl.dated ? tl.estimateLine(r.tasks) : tl.rangeText([a, b]).toLowerCase()}, ${plural(r.tasks.length, "task")}${you > 0 ? `, ${you} for you` : ""}${r.tasks.some((t) => P.chainIds.has(t.id)) ? ", on the longest path" : ""}${p ? `. ${prepText(p, P.story)}` : ""}${mark && mark !== "sel" ? `. ${MARK_WORD[mark]} the selected bar` : ""}`;
};
const badge = (r: Row, mark: Mark): Raw => {
  if (mark && mark !== "sel" && mark !== "in") return html`<span class="gt-mark"><span class="gt-mark-w">${MARK_WORD[mark]}</span><span class="gt-mark-g" aria-hidden="true">${MARK_GLYPH[mark]}</span></span>`;
  const you = r.tasks.filter(isOwner).length;
  return html`<span class="gt-n">${r.tasks.length}${you > 0 ? html`<span class="gt-you">${icon("person", 10)}${you}</span>` : ""}</span>`;
};
const tabbable = (P: Plan, r: Row, i: number): boolean => {
  const { M, win, lay } = P.st;
  return M.sel && lay.rows.indexOf(M.sel) >= win.s && lay.rows.indexOf(M.sel) < win.e ? r === M.sel : i === win.s;
};

/** One bar: its span, its ticks (the longest path in ink) and the owner's diamonds. */
const barAt = (P: Plan, r: Row, ts: readonly Issue[], cls: string, L: Line, k: number): string => {
  const { tl } = P;
  const { dated, count, today } = tl;
  const [a, b] = tl.span(ts, L);
  if (a === Infinity) return "";
  const ticks = new Map<number, { you: boolean; crit: boolean }>();
  for (const t of ts) {
    const s = L.P.get(t.id)?.a ?? a;
    const cur = ticks.get(s);
    const you = isOwner(t);
    const crit = P.st.o.path && P.chainIds.has(t.id);
    ticks.set(s, cur ? { you: cur.you || you, crit: cur.crit || crit } : { you, crit });
  }
  // On the calendar a bar is an estimate. It is solid until most of its tasks (9 in 10) are done; a light tail runs on to its last task
  // and to the date 9 in 10 estimates of that task beat (P90). A few late tasks therefore never stretch the whole bar past a deadline.
  const c = dated ? tl.tail(ts, L) : b;
  const ends = ts.flatMap((t) => (L.P.get(t.id) ? [L.P.get(t.id)?.b ?? 0] : [])).sort((x, y) => x - y);
  const solid = dated && ends.length > 2 ? Math.max(a, ends[Math.ceil(ends.length * 0.9) - 1] ?? b) : b;
  const tip = dated ? ` title="${esc(`${rowName(r)}, ${L.label}: estimate ${tl.rangeText([a, b])}${tl.nine(c)}`)}"` : "";
  const pace = dated ? ` pace-${k}` : "";
  // The whisker runs to the date 9 in 10 estimates beat; past the edge of the axis it is cut there and ends in an arrow that says so.
  const clipped = c > count;
  const p90 = c > solid ? `<span class="gt-tail${pace}${clipped ? " is-clipped" : ""}" style="--a:${solid + 1};--b:${Math.min(c, count)}"${clipped ? ` title="${esc(`Runs on to ${dayText(today, dayAt(today, c))}${P.adv ? " (9 in 10 estimates beat it)" : ""}`)}"` : ""} aria-hidden="true"></span>` : "";
  return `<span class="gt-bar${cls}${pace}" data-act="g-sel" data-id="${r.id}"${dated ? ` data-pace="${L.id}"` : ""}${tip} style="--a:${a};--b:${solid}" aria-hidden="true">${[...ticks].filter(([, x]) => !dated || x.crit || x.you).map(([s, x]) => `<i${x.crit ? ' class="c"' : ""} style="--s:${s - a}"></i>${x.you ? `<b style="--s:${s - a}"></b>` : ""}`).join("")}</span>${p90}`;
};
/** One bar per pace on a dated chart (drawn one under the other, the same size), one bar by steps. */
const bar = (P: Plan, r: Row, ts: readonly Issue[], cls: string): string => P.tl.lines.map((L, k) => barAt(P, r, ts, cls, L, k)).join("");
/** A part with an owner rule draws its preparation apart, so the move itself starts where the rule says. */
const bars = (P: Plan, r: Row): string => {
  const p = prepFor(P, r);
  if (!p) return bar(P, r, r.tasks, "");
  return bar(P, r, r.tasks.filter((t) => p.prepIds.has(t.id)), " is-prep") + bar(P, r, r.tasks.filter((t) => !p.prepIds.has(t.id)), "");
};

const toggleOf = (P: Plan, r: Row): Raw => {
  const { o, lay } = P.st;
  const button = (open: boolean, what: string): Raw => html`<button type="button" class="gt-tog" data-act="g-tog" data-id="${r.id}" data-key="tog:${r.id}" tabindex="-1" aria-expanded="${open ? "true" : "false"}" aria-label="${open ? "Hide" : "Show"} the ${what}">${icon(open ? "chevron-down" : "chevron-right", 14)}</button>`;
  if (r.level === 0 && r.section.groups.length > 0) return button(sectionOpen(r.section, o, P.adv, lay.holder), `rows of ${r.label}`);
  if (r.level === 1 && r.group?.expandable) return button(o.open.has(r.id), `${plural(r.tasks.length, "task")} of ${r.label}`);
  return html`<span class="gt-tog-sp" aria-hidden="true"></span>`;
};
export const rowHtml = (P: Plan, r: Row, i: number): Raw => {
  const { M } = P.st;
  const you = r.tasks.some(isOwner);
  const mark = M.marks.get(r.id) ?? "";
  const name = rowName(r);
  return html`<div class="gt-row lv-${r.level}${mark ? ` m-${mark}` : ""}${mark && mark !== "sel" && mark !== "in" ? " has-mark" : ""}${M.sel && !mark ? " is-dim" : ""}${you ? " has-you" : ""}" ${r.hue !== null ? raw(`data-w="${r.hue}"`) : ""} data-row="${r.id}" role="row" aria-rowindex="${i + 1}"><div class="gt-label" role="rowheader">${toggleOf(P, r)}<button type="button" class="gt-name" data-act="g-sel" data-id="${r.id}" data-key="${r.id}" tabindex="${tabbable(P, r, i) ? "0" : "-1"}" aria-pressed="${r === M.sel ? "true" : "false"}" aria-label="${desc(P, r, mark)}" title="${name}">${r.level === 0 && r.hue !== null ? raw('<span class="gt-dot" aria-hidden="true"></span>') : ""}<span class="gt-name-t">${r.level === 2 ? titleHtml(r.label) : r.label}</span>${P.adv && r.sub ? html`<span class="gt-sub">${r.sub}</span>` : ""}${badge(r, mark)}</button></div><div class="gt-track" role="cell">${raw(bars(P, r))}</div></div>`;
};

// ---- the details panel
/** Tasks in the same steps that neither wait for the selection nor are waited for by it. */
function parallelAt(S: Steps, tl: Timeline, M: Marking, L: Line): number {
  const { sel, up, down, selIds } = M;
  if (!sel || !up || !down) return 0;
  const [la, lb] = tl.span(sel.tasks, L);
  return S.tasks.filter((t) => !selIds.has(t.id) && !up.all.has(t.id) && !up.direct.has(t.id) && !down.all.has(t.id) && !down.direct.has(t.id) && (L.P.get(t.id)?.a ?? Infinity) <= lb && (L.P.get(t.id)?.b ?? 0) >= la).length;
}
/** "The last 3 tasks run past 31 Dec." when only some of the selection does. */
function lateAt(tl: Timeline, sel: Row, L: Line): string {
  const late = tl.dated ? sel.tasks.filter((t) => (L.P.get(t.id)?.b ?? 0) > tl.yeIdx).length : 0;
  return late > 0 && late < sel.tasks.length ? `The last ${plural(late, "task")} run${late === 1 ? "s" : ""} past 31 Dec.` : "";
}
/** The day a row's blocking tasks end (what the selection waits for), or its unlocked tasks start (what it unlocks). */
function dayOf(tl: Timeline, lay: Layout, r: Row, set: ReadonlySet<string>, kind: "end" | "start", L: Line = tl.L0): number | null {
  if (!tl.dated) return null;
  const xs = r.tasks.filter((t) => set.has(t.id) && (r.level === 0 || lay.owner.get(t.id) === r)).flatMap((t) => {
    const p = L.P.get(t.id);
    return p ? [kind === "end" ? p.b : p.a] : [];
  });
  return xs.length === 0 ? null : kind === "end" ? Math.max(...xs) : Math.min(...xs);
}

/** The rows a selection waits for or unlocks, soonest first, with the days they end or start. */
const linksHtml = (P: Plan, rs: readonly Row[], none: string, set: ReadonlySet<string>, kind: "end" | "start"): Raw => {
  const { tl, st } = P;
  const day = (r: Row, L?: Line): number | null => dayOf(tl, st.lay, r, set, kind, L);
  if (rs.length === 0) return html`<p class="muted">${none}</p>`;
  const sorted = [...rs].sort((x, y) => (day(x) ?? Infinity) - (day(y) ?? Infinity) || x.label.localeCompare(y.label));
  return html`<ul class="gt-links">${join(sorted.slice(0, 12).map((r) => html`<li ${r.hue !== null ? raw(`data-w="${r.hue}"`) : ""}><span class="gt-dot" aria-hidden="true"></span><button type="button" class="btn-link" data-act="g-sel" data-id="${r.id}" data-push="1" data-key="p:${r.id}">${rowName(r)}</button><span class="muted sm gt-when">${tl.dated ? join(tl.lines.map((L) => {
    const d = day(r, L);
    return d === null ? html`` : html`<span data-pace="${L.id}">${L.short}: ${kind === "end" ? "ends" : "starts"} ${dayText(tl.today, dayAt(tl.today, d))}</span>`;
  })) : tl.rangeText(tl.span(r.tasks))}</span></li>`))}${rs.length > 12 ? html`<li class="muted">and ${rs.length - 12} more</li>` : ""}</ul>`;
};
const selMeta = (P: Plan, sel: Row): Raw => {
  const { tl, S, st } = P;
  const you = sel.tasks.filter(isOwner).length;
  const yours = you > 0 ? html` · <span class="mp-you">${icon("person", 12)}${you} for you</span>` : "";
  if (!tl.dated) return html`<p class="gt-sel-meta">${tl.rangeText(tl.span(sel.tasks))} · ${plural(sel.tasks.length, "task")}${yours} · ${plural(parallelAt(S, tl, st.M, tl.L0), "other task")} in the same steps do not depend on it</p>`;
  return html`<p class="gt-sel-meta">${plural(sel.tasks.length, "task")}${yours}</p>
          <ul class="gt-sel-paces">${join(tl.lines.map((L) => html`<li data-pace="${L.id}"><strong>${L.label}:</strong> estimate ${tl.rangeText(tl.span(sel.tasks, L))}${tl.nine(tl.tail(sel.tasks, L))} · ${plural(parallelAt(S, tl, st.M, L), "other task")} at work at the same time do not depend on it. ${lateAt(tl, sel, L)}</li>`))}</ul>`;
};
export const panelHtml = (P: Plan): Raw => {
  const { st, adv, D, story } = P;
  const { sel, up, down } = st.M;
  const near = neighboursOf(st.lay, st.M);
  if (!sel || !up || !down || !near) return html`<p class="muted gt-empty">Select a bar to see what it waits for and what it unlocks.</p>`;
  const t0 = sel.level === 2 ? sel.tasks[0] : undefined;
  const p = prepFor(P, sel);
  const w = D.waveOf.get(sel.tasks[0]?.id ?? "");
  const sl = D.sliceOf.get(sel.tasks[0]?.id ?? "");
  return html`<div class="gt-sel-head"><h2 tabindex="-1">${rowName(sel)}</h2><button type="button" class="btn sm" data-act="g-sel" data-id="" data-key="g-clear">${icon("x", 14)}Clear</button></div>
      ${selMeta(P, sel)}
      ${p ? html`<p class="gt-prep">${icon("clock", 14)}<span>${prepText(p, story)}</span></p>` : ""}
      <div class="gt-sel-cols">
        <div class="gt-up"><h3>${icon("arrow-left", 14)}Waits for</h3>${linksHtml(P, near.upD, "Nothing. It can start in step 1.", up.direct, "end")}${near.upFar > 0 ? html`<p class="muted sm">and ${plural(near.upFar, "more bar")} further back</p>` : ""}</div>
        <div class="gt-down"><h3>${icon("arrow-right", 14)}Unlocks</h3>${linksHtml(P, near.downD, "Nothing waits for it.", down.direct, "start")}${near.downFar > 0 ? html`<p class="muted sm">and ${plural(near.downFar, "more bar")} later on</p>` : ""}</div>
      </div>
      ${adv && t0 ? html`<p class="gt-sel-links"><a class="btn sm" href="${hrefs.issue(t0)}">${icon("issue-open", 14)}Open the issue</a></p>` : ""}
      ${sel.level === 0 && sel.section.wave ? html`<p class="gt-sel-links"><a class="btn sm" href="${hrefs.map({ kind: "part", part: sel.section.wave.id })}">${icon("map", 14)}Show on the map</a></p>` : ""}
      ${adv && sel.group && sel.level === 1 && st.o.by !== "part" && w && sl ? html`<p class="gt-sel-links"><a class="btn sm" href="${hrefs.map({ kind: "group", part: w.id, epic: sl.id })}">${icon("map", 14)}Open on the map</a></p>` : ""}`;
};

// ---- the page
const seg = (label: string, on: boolean, k: string, v: string): Raw => html`<button type="button" class="btn-seg" data-act="g-set" data-k="${k}" data-v="${v}" data-key="set:${k}:${v}" aria-pressed="${on ? "true" : "false"}">${label}</button>`;
export const toolsHtml = (P: Plan): Raw => {
  const { st, adv, secs, ctx, tl } = P;
  const { o } = st;
  const allOpen = adv ? secs.every((s) => !o.shut.has(s.id)) : secs.filter((s) => s.groups.length > 0).every((s) => o.open.has(s.id));
  // Dates or steps and the grouping are what you choose most; everything else is one View menu.
  return html`<div class="gt-tools">
      ${ctx.schedule ? html`<span class="gt-tool"><span class="muted sm">Show</span><span class="seg-btns">${seg("Dates", tl.dated, "x", "dates")}${seg("Steps", !tl.dated, "x", "steps")}</span></span>` : ""}
      ${adv ? html`<span class="gt-tool"><span class="muted sm">Rows</span><span class="seg-btns">${seg("By part and task group", o.by === "wave", "by", "wave")}${seg("By repository", o.by === "repo", "by", "repo")}</span></span>` : ""}
      <a class="btn sm gt-cut" href="${hrefs.cut()}" data-key="cut-open">${icon("graph", 14)}What if we cut a part?</a>
      <details class="dd gt-view"><summary class="btn sm" data-key="view-menu">View${icon("chevron-down", 12)}</summary>
        <div class="dd-menu gt-view-menu">
          ${secs.some((x) => x.groups.length > 0) ? html`<button type="button" class="dd-item" data-act="g-set" data-k="all" data-v="${allOpen ? "shut" : "open"}" data-ids="${secs.filter((x) => x.groups.length > 0).map((x) => x.id).join(",")}" data-key="set:all">${allOpen ? "Collapse all" : "Expand all"}</button>` : ""}
          <button type="button" class="dd-item" data-act="g-set" data-k="path" data-v="${o.path ? "0" : "1"}" data-key="set:path" aria-pressed="${o.path ? "true" : "false"}" title="The longest path runs through: ${P.chainRows.join(", ")}">${icon("graph", 14)}Longest path</button>
          <button type="button" class="dd-item" data-act="words" data-key="words" title="What the words on this page mean">${icon("question", 14)}Words used on this page</button>
        </div></details>
    </div>`;
};

/** On a narrow screen the calendar is too wide to read: the parts come as a list with their finish, and the chart is one button away. */
const narrowHtml = (P: Plan): Raw => {
  const { tl, secs, ctx, adv } = P;
  const { today } = tl;
  const sched = ctx.schedule;
  return html`<ul class="gt-narrow" aria-label="Parts and when they finish">${join(secs.map((sec) => {
    const w = sec.wave;
    const whens = tl.dated && sched && w ? sched.paces.flatMap((p) => {
      const m = partMilestone(p, w.id);
      return m ? [html`<span class="muted gt-when" data-pace="${p.id}">${p.label}: finishes about ${dayText(today, parseDay(m.p50))}${adv ? `, 9 in 10 by ${dayText(today, parseDay(m.p90))}` : ""}</span>`] : [];
    }) : [];
    return whens.length > 0
      ? html`<li><strong>${sec.label}</strong><span class="muted">${plural(sec.tasks.length, "task")}</span>${join(whens)}</li>`
      : html`<li><strong>${sec.label}</strong><span class="muted">${plural(sec.tasks.length, "task")} · ${tl.rangeText(tl.span(sec.tasks)).toLowerCase()}</span></li>`;
  }))}</ul><p class="gt-cal-btn-row"><button type="button" class="btn gt-cal-btn" data-act="g-set" data-k="cal" data-v="${P.st.o.cal ? "0" : "1"}" data-key="set:cal" aria-pressed="${P.st.o.cal ? "true" : "false"}">${icon("roadmap", 14)}${P.st.o.cal ? "Show the list" : "Calendar"}</button></p>`;
};
const axisLabel = (tl: Timeline, i: number): string => {
  if (!tl.dated) return (i % 5 === 0 || i === 1 ? String(i) : "") || String(i);
  const d = dayAt(tl.today, i);
  // Months by name (January with its year), weeks by the Monday's day, so labels never run into each other.
  if (i === 1) return dayText(tl.today, d);
  if (d.getDate() === 1) return d.getMonth() === 0 ? `${MONTHS[0]} ${d.getFullYear()}` : (MONTHS[d.getMonth()] ?? "");
  // A calendar of many months has no room for the weeks: months only, so labels never run into each other.
  return tl.count <= 100 && d.getDay() === 1 && d.getDate() > 4 && i > 4 ? String(d.getDate()) : "";
};
const axisHtml = (tl: Timeline): Raw => join(Array.from({ length: tl.count }, (_, k) => {
  const i = k + 1;
  const five = tl.dated ? axisLabel(tl, i) !== "" : i % 5 === 0 || i === 1;
  return html`<span class="gt-sn ${five ? "five" : ""}">${tl.dated ? axisLabel(tl, i) : String(i)}</span>`;
}));
const headHtml = (P: Plan): Raw => {
  const { tl, S, adv } = P;
  const facts = P.ctx.facts;
  const peak = Math.max(1, ...S.width);
  const peakAt = S.width.indexOf(peak) + 1;
  const today = tl.today;
  return html`<header class="gt-head"><div class="gt-title"><h1>What runs in parallel, and what waits for what</h1>${tl.dated ? html`<span class="st-chip gt-badge ${facts?.outOfDate ? "gt-old" : ""}">${facts ? ageText(facts).replace(/\.$/, "") : "Estimate"}</span>` : ""}</div>
      <p class="gt-lead">${tl.dated ? `Each group is drawn once per pace. ${adv ? "A bar runs until 9 in 10 of its tasks are done, the thin line to the date 9 in 10 estimates beat. " : ""}Select a bar to see what it waits for and unlocks.` : "Each bar is a group of work, and left to right are steps, not dates. Select a bar to see what it waits for and what it unlocks."} The number beside a name counts all tasks, including yours and unscheduled.</p>
      ${tl.dated && facts
        ? html`<ul class="gt-paces" aria-label="What the bars show: the estimate at each pace, and the work that is yours">${join(facts.paces.map((p, k) => html`<li data-pace="${p.id}"><span class="gt-pace-key pace-${k}" aria-hidden="true"></span><div><strong>${p.label}</strong><span>${p.yearText}${p.finish ? `; all done about ${dayText(today, p.finish.p50)}${adv ? `, 9 in 10 by ${dayText(today, p.finish.p90)}` : ""}` : ""}.</span></div></li>`))}<li><span class="gt-owner-key" style="color:var(--owner)" aria-hidden="true">◆</span><div><strong>Yours</strong><span>A diamond is a task only you can do.</span></div></li></ul>`
        : html`<p class="gt-key"><strong>${S.count}</strong> steps from the first task to the last; at most <strong>${peak}</strong> tasks in one step (step ${peakAt}).</p>`}</header>`;
};
/** The page's first draw: the first window of rows is in it, and plan-events.ts draws the others as the chart scrolls. */
export const bodyHtml = (P: Plan): Raw => {
  const { tl, st } = P;
  const { rows } = st.lay;
  const { win, M, o } = st;
  const { dated, count } = tl;
  return html`<div class="container page-body gt-page${o.cal ? " show-cal" : ""}">
    ${headHtml(P)}
    ${narrowHtml(P)}
    ${toolsHtml(P)}
    <div class="gt-body">
    <div class="gt ${M.sel ? "has-sel" : ""} ${dated ? "is-dated" : ""}" style="--steps:${count};--rows:${rows.length}">
      <div class="gt-scroll" role="region" tabindex="0" aria-label="Chart: ${plural(rows.length, "row")} over ${dated ? plural(count, "day") : plural(count, "step")}">
        <div class="gt-axis"><div class="gt-label gt-axis-l"><span>${dated ? "Date" : "Step"}</span></div><div class="gt-track gt-nums">${axisHtml(tl)}</div></div>
        <div class="gt-rows" role="table" aria-label="Plan rows" aria-rowcount="${rows.length}" style="height:calc(${rows.length} * var(--rh))"><div class="gt-win" style="top:calc(${win.s} * var(--rh))">${join(rows.slice(win.s, win.e).map((r, k) => rowHtml(P, r, win.s + k)))}</div>${dated && tl.yeIdx <= count ? html`<div class="gt-ye" style="--x:${tl.yeIdx}" aria-hidden="true"><span>31 Dec</span></div>` : ""}</div>
      </div>
    </div>
    <aside class="gt-panel${M.sel ? "" : " is-empty"}" aria-live="polite" aria-label="Selected bar">${panelHtml(P)}</aside>
    </div>
  </div>`;
};
