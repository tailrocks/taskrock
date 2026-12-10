import type { Ctx } from "./ctx";
import { dayAt, dayIndex, dayText } from "./dates";
import { labelOf, refOf } from "./labels";
import { stepText, waveText, type MapData, type Steps, type Wave } from "./mapdata";
import type { Issue } from "./model";
import { hrefs } from "./router";
import type { PaceT } from "./schema";
import { areaLabel, areasOfPart } from "./zoom-tree";

// The plan chart's model (#/plan): the address, the rows, the selection's marks and where each task sits on the x-axis.
// Pure: no DOM and no view. plan-view.ts draws it and plan-events.ts reacts to the page.

// ---- the address
export type By = "part" | "wave" | "repo";
export interface Opts {
  readonly by: By;
  /** Advanced: sections hidden (all others show). */
  readonly shut: ReadonlySet<string>;
  /** Advanced: task groups opened into tasks. Simple: parts opened (all others show as one row). */
  readonly open: ReadonlySet<string>;
  readonly sel: string | null;
  readonly path: boolean;
  /** The x-axis: calendar dates (default when the plan has a schedule) or dependency steps. */
  readonly x: "steps" | null;
  /** Narrow screens: show the calendar chart instead of the list of parts. */
  readonly cal: boolean;
}
const list = (p: URLSearchParams, k: string): Set<string> => new Set((p.get(k) ?? "").split(",").filter(Boolean));
export function optsOf(p: URLSearchParams, adv: boolean): Opts {
  const by: By = !adv ? "part" : p.get("by") === "repo" ? "repo" : "wave";
  return { by, shut: adv ? list(p, "shut") : new Set(), open: list(p, "open"), sel: p.get("sel"), path: p.get("path") === "1", x: p.get("x") === "steps" ? "steps" : null, cal: p.get("cal") === "1" };
}
export function hrefOf(o: Opts): string {
  return hrefs.plan({
    by: o.by === "repo" ? "repo" : null,
    shut: o.shut.size > 0 ? [...o.shut].join(",") : null,
    open: o.open.size > 0 ? [...o.open].join(",") : null,
    sel: o.sel,
    path: o.path ? "1" : null,
    x: o.x,
    cal: o.cal ? "1" : null,
  });
}
export const toggled = (s: ReadonlySet<string>, id: string): Set<string> => {
  const n = new Set(s);
  if (n.has(id)) n.delete(id);
  else n.add(id);
  return n;
};
export const same = (a: Opts, b: Opts): boolean => a.cal === b.cal && a.by === b.by && a.path === b.path && a.x === b.x && [...a.shut].join() === [...b.shut].join() && [...a.open].join() === [...b.open].join();

// ---- rows
interface Group {
  readonly id: string;
  readonly label: string;
  readonly sub: string;
  readonly tasks: readonly Issue[];
  readonly hue: number | null;
  /** Advanced: a group of tasks that opens into one row per task. */
  readonly expandable: boolean;
}
export interface Section {
  readonly id: string;
  readonly label: string;
  /** What a row of this section is called after: "<part name>: <task group>", "<id>: <title>". */
  readonly short: string;
  readonly hue: number | null;
  readonly tasks: readonly Issue[];
  readonly groups: readonly Group[];
  readonly wave: Wave | null;
}
/** One drawn row: a section's summary, a group, or one task. */
export interface Row {
  readonly id: string;
  readonly level: 0 | 1 | 2;
  readonly label: string;
  readonly sub: string;
  readonly tasks: readonly Issue[];
  readonly hue: number | null;
  readonly section: Section;
  readonly group: Group | null;
}
/** The words the story gives a plan: each part's name, and the area each product plan belongs to. */
export interface Naming {
  readonly nameOf: (w: Wave) => string;
  readonly areas: Readonly<Record<string, string>>;
}

/** The sections of a plan, built once per plan and grouping. */
const sectionCache = new WeakMap<MapData, Map<By, Section[]>>();
export function sections(D: MapData, names: Naming, by: By): Section[] {
  const m = sectionCache.get(D) ?? new Map<By, Section[]>();
  sectionCache.set(D, m);
  const hit = m.get(by);
  if (hit) return hit;
  const made = buildSections(D, names, by);
  m.set(by, made);
  return made;
}
function buildSections(D: MapData, names: Naming, by: By): Section[] {
  const stepOf = (t: Issue): number => D.steps.of.get(t.id) ?? 1;
  const first = (ts: readonly Issue[]): number => Math.min(...ts.map(stepOf));
  const order = (a: { tasks: readonly Issue[] }, b: { tasks: readonly Issue[] }): number => first(a.tasks) - first(b.tasks) || b.tasks.length - a.tasks.length;
  const bucket = <K>(ts: readonly Issue[], key: (t: Issue) => K): Map<K, Issue[]> => {
    const m = new Map<K, Issue[]>();
    for (const t of ts) {
      const k = key(t);
      const cur = m.get(k);
      if (cur) cur.push(t);
      else m.set(k, [t]);
    }
    return m;
  };
  const byStep = (ts: readonly Issue[]): Issue[] => [...ts].sort((a, b) => stepOf(a) - stepOf(b) || a.order - b.order);
  if (by === "part") {
    return D.waves.map((w): Section => {
      const name = names.nameOf(w);
      // The areas of a part are the map's: one grouping on both pages (zoom-tree.ts).
      const groups = areasOfPart(D, names.areas, w).map((a): Group => ({ id: `a:${w.id}:${a.name}`, label: areaLabel(a.name, name), sub: "", tasks: a.tasks, hue: w.hue, expandable: false })).sort(order);
      // A part with one area needs no second row that repeats it, and no toggle that opens nothing.
      return { id: `s:${w.id}`, label: name, short: name, hue: w.hue, tasks: w.tasks, groups: groups.length > 1 ? groups : [], wave: w };
    });
  }
  if (by === "wave") {
    return D.waves.map((w): Section => ({
      id: `s:${w.id}`,
      label: `${waveText(w)}`,
      short: w.id,
      hue: w.hue,
      tasks: w.tasks,
      groups: w.slices.map((s): Group => ({ id: `e:${w.id}:${s.id}`, label: s.label, sub: D.productOf(s.epic.plan).name, tasks: byStep(s.tasks), hue: w.hue, expandable: true })).sort(order),
      wave: w,
    }));
  }
  const repos = bucket(D.steps.tasks, (t) => t.repoFull);
  return [...repos]
    .map(([repo, ts]): Section => {
      const groups = [...bucket(ts, (t) => D.sliceOf.get(t.id)?.reviewId ?? t.id)].map(([gid, l]): Group => {
        const s = D.sliceOf.get(l[0]?.id ?? "");
        const w = D.waveOf.get(l[0]?.id ?? "");
        return { id: `e:${repo}:${gid}`, label: s?.label ?? gid, sub: w ? w.id : "", tasks: byStep(l), hue: w?.hue ?? null, expandable: true };
      });
      return { id: `r:${repo}`, label: repo, short: repo.split("/").pop() ?? repo, hue: null, tasks: ts, groups: groups.sort(order), wave: null };
    })
    .sort(order);
}

/** The section that holds row `id`, whether or not that row is drawn now. */
export function holderOf(secs: readonly Section[], id: string | null): Section | null {
  if (!id) return null;
  const task = id.startsWith("t:") ? id.slice(2) : null;
  return secs.find((s) => s.id === id || s.groups.some((g) => g.id === id) || (task !== null && s.tasks.some((t) => t.id === task))) ?? null;
}
export const sectionOpen = (s: Section, o: Opts, adv: boolean, holder: Section | null): boolean => (adv ? !o.shut.has(s.id) : o.open.has(s.id) || s === holder);

function visibleRows(D: MapData, secs: readonly Section[], o: Opts, adv: boolean): Row[] {
  const rows: Row[] = [];
  const holder = holderOf(secs, o.sel);
  for (const sec of secs) {
    rows.push({ id: sec.id, level: 0, label: sec.label, sub: "", tasks: sec.tasks, hue: sec.hue, section: sec, group: null });
    if (!sectionOpen(sec, o, adv, holder)) continue;
    for (const g of sec.groups) {
      rows.push({ id: g.id, level: 1, label: g.label, sub: g.sub, tasks: g.tasks, hue: g.hue, section: sec, group: g });
      if (g.expandable && o.open.has(g.id)) for (const t of g.tasks) rows.push({ id: `t:${t.id}`, level: 2, label: labelOf(D, t), sub: refOf(t), tasks: [t], hue: g.hue, section: sec, group: g });
    }
  }
  return rows;
}

/** The most specific drawn row that holds each task. */
function ownerRows(rows: readonly Row[]): Map<string, Row> {
  const m = new Map<string, Row>();
  for (const r of rows) {
    for (const t of r.tasks) {
      const cur = m.get(t.id);
      if (!cur || cur.level < r.level) m.set(t.id, r);
    }
  }
  return m;
}

/** The rows drawn for one set of options, with what answers "which row holds this task" and "which section holds the selection". */
export interface Layout {
  readonly rows: readonly Row[];
  readonly owner: ReadonlyMap<string, Row>;
  readonly byId: ReadonlyMap<string, Row>;
  readonly holder: Section | null;
}
export function layoutOf(D: MapData, secs: readonly Section[], o: Opts, adv: boolean): Layout {
  const rows = visibleRows(D, secs, o, adv);
  return { rows, owner: ownerRows(rows), byId: new Map(rows.map((r) => [r.id, r])), holder: holderOf(secs, o.sel) };
}
/** What a row is called: a section by its label, anything below it after its section. */
export const rowName = (r: Row): string => (r.level === 0 ? r.label : `${r.section.short}: ${r.label}`);

// ---- the selection
/** Every task reachable from `start` through `next`, with the first hop apart. */
type Reach = { direct: Set<string>; all: Set<string> };
function reach(start: readonly Issue[], next: (t: Issue) => readonly Issue[]): Reach {
  const inside = new Set(start.map((t) => t.id));
  const direct = new Set<string>();
  const all = new Set<string>();
  const queue: Issue[] = [];
  for (const t of start) {
    for (const x of next(t)) {
      if (!inside.has(x.id) && !direct.has(x.id)) {
        direct.add(x.id);
        queue.push(x);
      }
    }
  }
  while (queue.length > 0) {
    const t = queue.pop();
    if (!t || all.has(t.id)) continue;
    all.add(t.id);
    for (const x of next(t)) if (!inside.has(x.id) && !all.has(x.id)) queue.push(x);
  }
  return { direct, all };
}

export type Mark = "sel" | "in" | "both" | "up1" | "up" | "down1" | "down" | "";
export const MARK_WORD: Readonly<Record<Mark, string>> = { sel: "Selected", in: "Inside", both: "Both ways", up1: "Waits for", up: "Further back", down1: "Unlocks", down: "Later on", "": "" };
export const MARK_GLYPH: Readonly<Record<Mark, string>> = { sel: "", in: "", both: "↔", up1: "←", up: "←", down1: "→", down: "→", "": "" };

export type Marking = { readonly sel: Row | null; readonly marks: Map<string, Mark>; readonly up: Reach | null; readonly down: Reach | null; readonly selIds: Set<string> };
/** Every row's mark for a selection, and what the panel needs. */
export function marksFor(D: Pick<MapData, "needs" | "unlocks">, lay: Layout, selId: string | null): Marking {
  const { rows, owner, byId } = lay;
  const sel = selId ? (byId.get(selId) ?? null) : null;
  if (!sel) return { sel: null, marks: new Map<string, Mark>(), up: null, down: null, selIds: new Set<string>() } as const;
  const up = reach(sel.tasks, D.needs);
  const down = reach(sel.tasks, D.unlocks);
  const selIds = new Set(sel.tasks.map((t) => t.id));
  const marks = new Map<string, Mark>();
  for (const r of rows) {
    let m: Mark = "";
    if (r === sel) m = "sel";
    else if ((r.tasks.length > 0 && r.tasks.every((t) => selIds.has(t.id))) || (r.level === 0 && r.tasks.some((t) => selIds.has(t.id)))) m = "in";
    else {
      const own = r.level === 0 ? r.tasks : r.tasks.filter((t) => owner.get(t.id) === r);
      const u1 = own.some((t) => up.direct.has(t.id));
      const d1 = own.some((t) => down.direct.has(t.id));
      m = u1 && d1 ? "both" : u1 ? "up1" : d1 ? "down1" : own.some((t) => up.all.has(t.id)) ? "up" : own.some((t) => down.all.has(t.id)) ? "down" : "";
    }
    if (m) marks.set(r.id, m);
  }
  return { sel, marks, up, down, selIds } as const;
}

/** The panel's facts about a selection: the rows it waits for and unlocks, and how many other tasks work at the same time. */
export interface Neighbours {
  readonly upD: readonly Row[];
  readonly downD: readonly Row[];
  readonly upFar: number;
  readonly downFar: number;
}
export function neighboursOf(lay: Layout, M: Marking): Neighbours | null {
  const { sel, up, down, selIds } = M;
  if (!sel || !up || !down) return null;
  const rowsWith = (ids: ReadonlySet<string>): Row[] => {
    const seen = new Map<string, Row>();
    for (const id of ids) {
      const r = lay.owner.get(id);
      if (r && r !== sel && !r.tasks.every((t) => selIds.has(t.id))) seen.set(r.id, r);
    }
    return [...seen.values()];
  };
  const upD = rowsWith(up.direct);
  const downD = rowsWith(down.direct);
  return { upD, downD, upFar: rowsWith(up.all).filter((r) => !upD.includes(r)).length, downFar: rowsWith(down.all).filter((r) => !downD.includes(r)).length };
}

// ---- the x-axis

/** Where a task sits on the x-axis: from a to b, with a P90 tail to c. */
export interface Pos {
  readonly a: number;
  readonly b: number;
  readonly c: number;
}
const posCache = new WeakMap<object, Map<string, Map<string, Pos>>>();
/** One line on the chart: the tasks' places at one pace (on the calendar), or by step. A dated chart has one line per pace, drawn together with equal weight. */
export interface Line {
  readonly id: string;
  readonly label: string;
  readonly short: string;
  readonly P: ReadonlyMap<string, Pos>;
}

/** The last day of the month `d` is in, as YYYY-MM-DD. */
const monthEnd = (d: Date): string => {
  const e = new Date(d.getFullYear(), d.getMonth() + 1, 0);
  return `${e.getFullYear()}-${String(e.getMonth() + 1).padStart(2, "0")}-${String(e.getDate()).padStart(2, "0")}`;
};

/** Where each task sits on the x-axis at one pace (or by steps): parsed once per plan, pace and day, not on every render. */
function positionsOf(S: Steps, today: Date, pace: PaceT | null): Map<string, Pos> {
  const stepOf = (t: Issue): number => S.of.get(t.id) ?? 1;

  const cacheKey = `${pace?.id ?? "steps"}|${today.toDateString()}`;
  const cached = posCache.get(S)?.get(cacheKey);
  if (cached) return cached;
  const P = new Map<string, Pos>();
  for (const t of S.tasks) {
    if (!pace) {
      const st = stepOf(t);
      P.set(t.id, { a: st, b: st, c: st });
      continue;
    }
    const e = pace.tasks[t.id];
    if (e) P.set(t.id, { a: dayIndex(today, e.start), b: dayIndex(today, e.end), c: Math.max(dayIndex(today, e.end), dayIndex(today, e.p90end)) });
  }
  posCache.set(S, (posCache.get(S) ?? new Map<string, Map<string, Pos>>()).set(cacheKey, P));
  return P;
}

/** The chart's axis and the words for a span on it: calendar days from the estimate's start, or dependency steps. */
export interface Timeline {
  readonly today: Date;
  readonly dated: boolean;
  readonly lines: readonly Line[];
  readonly L0: Line;
  /** Day index of 31 December. */
  readonly yeIdx: number;
  /** Columns on the axis. */
  readonly count: number;
  readonly span: (ts: readonly Issue[], L?: Line) => [number, number];
  readonly tail: (ts: readonly Issue[], L?: Line) => number;
  /** "Steps 2 to 9", or "Dec 9 to Jan 20" on the calendar. */
  readonly rangeText: (r: readonly [number, number]) => string;
  /** ", 9 in 10 by Jan 28": the date 9 in 10 estimates beat. Simple gives the typical dates only; Advanced adds this. */
  readonly nine: (day: number) => string;
  /** "Steady: estimate Dec 9 to Jan 20, 9 in 10 by Jan 28", once per line, each with its name: on the calendar neither pace is the answer. */
  readonly estimateLine: (ts: readonly Issue[]) => string;
}
export function timelineOf(ctx: Pick<Ctx, "facts" | "schedule">, S: Steps, o: Opts, adv: boolean): Timeline {
  // Where a task sits on the x-axis: from a to b, with a P90 tail to c. Steps: one column. Dates: calendar days from today.
  // The calendar starts where the estimate starts, not at the viewer's clock: bars keep their place when the page is opened later.
  const today = ctx.facts?.start ?? new Date();
  const sched = ctx.schedule;
  const dated = sched !== null && o.x !== "steps";
  const posOf = (pace: PaceT | null): Map<string, Pos> => positionsOf(S, today, pace);
  const lines: readonly Line[] = sched && dated ? sched.paces.map((p) => ({ id: p.id, label: p.label, short: p.short, P: posOf(p) })) : [{ id: "steps", label: "Steps", short: "Steps", P: posOf(null) }];
  const L0 = lines[0] as Line;
  const yeIdx = ctx.facts ? dayIndex(today, `${ctx.facts.yearEnd.getFullYear()}-12-31`) : dayIndex(today, `${today.getFullYear()}-12-31`);
  // The axis ends where the last task of either pace typically ends, to the end of that month: the date the owner decides on sits in the
  // first screenful, and the 9-in-10 whiskers that run on past the edge are cut there with an arrow.
  const lastDay = dated ? Math.max(1, ...lines.flatMap((l) => [...l.P.values()].map((p) => p.b))) : S.count;
  const count = dated ? Math.max(yeIdx + 7, dayIndex(today, monthEnd(dayAt(today, lastDay)))) : S.count;
  const span = (ts: readonly Issue[], L: Line = L0): [number, number] => {
    let a = Infinity;
    let b = 0;
    for (const t of ts) {
      const p = L.P.get(t.id);
      if (!p) continue;
      if (p.a < a) a = p.a;
      if (p.b > b) b = p.b;
    }
    return [a, b];
  };
  const tail = (ts: readonly Issue[], L: Line = L0): number => Math.max(0, ...ts.map((t) => L.P.get(t.id)?.c ?? 0));
  const rangeText = (r: readonly [number, number]): string => {
    if (r[0] === Infinity) return dated ? "No date estimate" : "No step";
    if (!dated) return stepText(r);
    const [x, y] = [dayText(today, dayAt(today, r[0])), dayText(today, dayAt(today, r[1]))];
    return x === y ? x : `${x} to ${y}`;
  };
  const nine = (day: number): string => (adv ? `, 9 in 10 by ${dayText(today, dayAt(today, day))}` : "");
  const estimateLine = (ts: readonly Issue[]): string => lines.map((L) => `${L.label}: estimate ${rangeText(span(ts, L))}${nine(tail(ts, L))}`).join("; ");
  return { today, dated, lines, L0, yeIdx, count, span, tail, rangeText, nine, estimateLine };
}

