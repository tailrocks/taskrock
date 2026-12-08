import type { Ctx, View } from "./ctx";
import { esc, html, join, plural, raw, type Raw } from "./html";
import { icon } from "./icons";
import { labelOf } from "./map";
import { dayAt, dayIndex, dayText, MONTHS } from "./dates";
import { isOwner, mapData, prepOf, stepText, type MapData, type Prep, type Wave, waveText } from "./mapdata";
import type { Issue } from "./model";
import { advanced } from "./mode";
import { refOf } from "./proposal";
import { hrefs, parseHash, type Route } from "./router";
import { partOf, storyOf, type Story } from "./story";
import { titleHtml } from "./ui";

// The plan as a Gantt chart without dates (#/plan). The x-axis is the dependency step (mapdata.ts owns it): bars that
// overlap can run in parallel. Selecting a bar marks what it waits for and what it unlocks; that is patched in place.
// Rows carry only their identity (data-id); every address is built from the current URL when an action runs.

// ---- the address
type By = "part" | "wave" | "repo";
interface Opts {
  readonly by: By;
  /** Advanced: sections hidden (all others show). */
  readonly shut: ReadonlySet<string>;
  /** Advanced: task groups opened into tasks. Simple: parts opened (all others show as one row). */
  readonly open: ReadonlySet<string>;
  readonly sel: string | null;
  readonly wide: boolean;
  readonly path: boolean;
  /** Dim every row that holds no task for the owner. */
  readonly me: boolean;
  /** The x-axis: calendar dates (default when the plan has a schedule) or dependency steps. */
  readonly x: "steps" | null;
}
const list = (p: URLSearchParams, k: string): Set<string> => new Set((p.get(k) ?? "").split(",").filter(Boolean));
function optsOf(p: URLSearchParams, adv: boolean): Opts {
  const by: By = !adv ? "part" : p.get("by") === "repo" ? "repo" : "wave";
  return { by, shut: adv ? list(p, "shut") : new Set(), open: list(p, "open"), sel: p.get("sel"), wide: p.get("z") === "wide", path: p.get("path") !== "0", me: p.get("me") === "1", x: p.get("x") === "steps" ? "steps" : null };
}
function hrefOf(o: Opts): string {
  return hrefs.plan({
    by: o.by === "repo" ? "repo" : null,
    shut: o.shut.size > 0 ? [...o.shut].join(",") : null,
    open: o.open.size > 0 ? [...o.open].join(",") : null,
    sel: o.sel,
    z: o.wide ? "wide" : null,
    path: o.path ? null : "0",
    me: o.me ? "1" : null,
    x: o.x,
  });
}
const toggled = (s: ReadonlySet<string>, id: string): Set<string> => {
  const n = new Set(s);
  if (n.has(id)) n.delete(id);
  else n.add(id);
  return n;
};
const same = (a: Opts, b: Opts): boolean => a.by === b.by && a.wide === b.wide && a.path === b.path && a.me === b.me && a.x === b.x && [...a.shut].join() === [...b.shut].join() && [...a.open].join() === [...b.open].join();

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
interface Section {
  readonly id: string;
  readonly label: string;
  /** What a row of this section is called after: "Atlas: Chain data and prices", "W1: Landing flow". */
  readonly short: string;
  readonly hue: number | null;
  readonly tasks: readonly Issue[];
  readonly groups: readonly Group[];
  readonly wave: Wave | null;
}
/** One drawn row: a section's summary, a group, or one task. */
interface Row {
  readonly id: string;
  readonly level: 0 | 1 | 2;
  readonly label: string;
  readonly sub: string;
  readonly tasks: readonly Issue[];
  readonly hue: number | null;
  readonly section: Section;
  readonly group: Group | null;
}

/** The sections of a plan, built once per plan and grouping. */
const sectionCache = new WeakMap<MapData, Map<By, Section[]>>();
function sections(D: MapData, story: Story, by: By): Section[] {
  const m = sectionCache.get(D) ?? new Map<By, Section[]>();
  sectionCache.set(D, m);
  const hit = m.get(by);
  if (hit) return hit;
  const made = buildSections(D, story, by);
  m.set(by, made);
  return made;
}
function buildSections(D: MapData, story: Story, by: By): Section[] {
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
      const name = partOf(story, w).name;
      const areas = bucket(w.tasks, (t) => story.areas[t.plan] ?? D.productOf(t.plan).name);
      const groups = [...areas].map(([area, ts]): Group => ({ id: `a:${w.id}:${area}`, label: area === name ? "core" : area, sub: "", tasks: ts, hue: w.hue, expandable: false })).sort(order);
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
function holderOf(secs: readonly Section[], id: string | null): Section | null {
  if (!id) return null;
  const task = id.startsWith("t:") ? id.slice(2) : null;
  return secs.find((s) => s.id === id || s.groups.some((g) => g.id === id) || (task !== null && s.tasks.some((t) => t.id === task))) ?? null;
}
const sectionOpen = (s: Section, o: Opts, adv: boolean, holder: Section | null): boolean => (adv ? !o.shut.has(s.id) : o.open.has(s.id) || s === holder);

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

/** Every task reachable from `start` through `next`, with the first hop apart. */
function reach(start: readonly Issue[], next: (t: Issue) => readonly Issue[]): { direct: Set<string>; all: Set<string> } {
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

type Mark = "sel" | "in" | "both" | "up1" | "up" | "down1" | "down" | "";
const MARK_WORD: Readonly<Record<Mark, string>> = { sel: "Selected", in: "Inside", both: "Both ways", up1: "Waits for", up: "Further back", down1: "Unlocks", down: "Later on", "": "" };
const MARK_GLYPH: Readonly<Record<Mark, string>> = { sel: "", in: "", both: "↔", up1: "←", up: "←", down1: "→", down: "→", "": "" };

const prepText = (p: Prep, story: Story): string => {
  const names = p.after.map((w) => partOf(story, w).name);
  return `Preparation (${plural(p.prep, "task")}) can start early. The move itself starts at step ${p.start}, after the work it waits for in ${names.slice(0, -1).join(", ")}${names.length > 1 ? " and " : ""}${names.at(-1) ?? ""}.`;
};

/** Where a task sits on the x-axis: from a to b, with a P90 tail to c. */
interface Pos {
  readonly a: number;
  readonly b: number;
  readonly c: number;
}
const posCache = new WeakMap<object, Map<string, Map<string, Pos>>>();

// ---- view
export function planView(ctx: Ctx, params: URLSearchParams): View {
  const D = mapData(ctx);
  const S = D.steps;
  const adv = advanced();
  let o = optsOf(params, adv);
  const story = storyOf(ctx);
  const secs = sections(D, story, o.by);
  let rows = visibleRows(D, secs, o, adv);
  let owner = ownerRows(rows);
  let byId = new Map(rows.map((r) => [r.id, r]));
  const stepOf = (t: Issue): number => S.of.get(t.id) ?? 1;
  // Where a task sits on the x-axis: from a to b, with a P90 tail to c. Steps: one column. Dates: calendar days from today.
  const today = new Date();
  const sched = ctx.schedule;
  const dated = sched !== null && o.x !== "steps";
  // Calendar positions are parsed once per plan and day, not on every render.
  const cacheKey = `${dated ? "d" : "s"}${today.toDateString()}`;
  const cached = posCache.get(S)?.get(cacheKey);
  const P = cached ?? new Map<string, Pos>();
  if (!cached) posCache.set(S, (posCache.get(S) ?? new Map<string, Map<string, Pos>>()).set(cacheKey, P));
  for (const t of cached ? [] : S.tasks) {
    if (!dated) {
      const st = stepOf(t);
      P.set(t.id, { a: st, b: st, c: st });
      continue;
    }
    const e = sched.tasks[t.id];
    if (e) P.set(t.id, { a: dayIndex(today, e.start), b: dayIndex(today, e.end), c: Math.max(dayIndex(today, e.end), dayIndex(today, e.p90end)) });
  }
  const yeIdx = dayIndex(today, `${today.getFullYear()}-12-31`);
  const count = dated ? Math.max(1, ...[...P.values()].map((p) => p.c)) : S.count;
  const span = (ts: readonly Issue[]): [number, number] => {
    let a = Infinity;
    let b = 0;
    for (const t of ts) {
      const p = P.get(t.id);
      if (!p) continue;
      if (p.a < a) a = p.a;
      if (p.b > b) b = p.b;
    }
    return [a, b];
  };
  const tail = (ts: readonly Issue[]): number => Math.max(0, ...ts.map((t) => P.get(t.id)?.c ?? 0));
  /** "Steps 2 to 9", or "Dec 9 to Jan 20" on the calendar. */
  const rangeText = (r: readonly [number, number]): string => {
    if (r[0] === Infinity) return dated ? "No date estimate" : "No step";
    if (!dated) return stepText(r);
    const [x, y] = [dayText(today, dayAt(today, r[0])), dayText(today, dayAt(today, r[1]))];
    return x === y ? x : `${x} to ${y}`;
  };
  const chainIds = new Set(S.chain.map((t) => t.id));
  const name = (r: Row): string => (r.level === 0 ? r.label : `${r.section.short}: ${r.label}`);
  const prepFor = (r: Row): Prep | null => (r.section.wave && r.level === 0 ? prepOf(D, r.section.wave, partOf(story, r.section.wave).waitsFor) : null);

  /** Every row's mark for a selection, and what the panel needs. */
  const marking = (selId: string | null) => {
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
  };
  let M = marking(o.sel);

  const desc = (r: Row, mark: Mark): string => {
    const [a, b] = span(r.tasks);
    const you = r.tasks.filter(isOwner).length;
    const p = prepFor(r);
    return `${name(r)}: ${dated ? `estimate ${rangeText([a, b])}, 9 in 10 by ${dayText(today, dayAt(today, tail(r.tasks)))}` : rangeText([a, b]).toLowerCase()}, ${plural(r.tasks.length, "task")}${you > 0 ? `, ${you} for you` : ""}${r.tasks.some((t) => chainIds.has(t.id)) ? ", on the longest path" : ""}${p ? `. ${prepText(p, story)}` : ""}${mark && mark !== "sel" ? `. ${MARK_WORD[mark]} the selected bar` : ""}`;
  };
  const badge = (r: Row, mark: Mark): Raw => {
    if (mark && mark !== "sel" && mark !== "in") return html`<span class="gt-mark"><span class="gt-mark-w">${MARK_WORD[mark]}</span><span class="gt-mark-g" aria-hidden="true">${MARK_GLYPH[mark]}</span></span>`;
    const you = r.tasks.filter(isOwner).length;
    return html`<span class="gt-n">${r.tasks.length}${you > 0 ? html`<span class="gt-you">${icon("person", 10)}${you}</span>` : ""}</span>`;
  };
  // Only the rows in view are in the page (a window over `rows`): every action costs about as much as one screen.
  const selIndex = o.sel ? rows.findIndex((r) => r.id === o.sel) : -1;
  let win = { s: Math.max(0, selIndex - 15), e: Math.min(rows.length, Math.max(0, selIndex - 15) + 60) };
  const tabbable = (r: Row, i: number): boolean => (M.sel && rows.indexOf(M.sel) >= win.s && rows.indexOf(M.sel) < win.e ? r === M.sel : i === win.s);

  /** One bar: its span, its ticks (the longest path in ink) and the owner's diamonds. */
  const bar = (r: Row, ts: readonly Issue[], cls: string): string => {
    const [a, b] = span(ts);
    if (a === Infinity) return "";
    const ticks = new Map<number, { you: boolean; crit: boolean }>();
    for (const t of ts) {
      const s = P.get(t.id)?.a ?? a;
      const cur = ticks.get(s);
      const you = isOwner(t);
      const crit = o.path && chainIds.has(t.id);
      ticks.set(s, cur ? { you: cur.you || you, crit: cur.crit || crit } : { you, crit });
    }
    // On the calendar a bar is an estimate: it says so, and its light tail runs to the date 9 in 10 estimates beat (P90).
    const c = dated ? tail(ts) : b;
    // The word shows only where labelBars() finds room for all of it; the tooltip always carries the estimate.
    const est = dated ? '<span class="gt-est" hidden>estimate</span>' : "";
    const tip = dated ? ` title="${esc(`${name(r)}: estimate ${rangeText([a, b])}, 9 in 10 by ${dayText(today, dayAt(today, c))}`)}"` : "";
    const p90 = c > b ? `<span class="gt-tail" style="--a:${b + 1};--b:${c}" aria-hidden="true"></span>` : "";
    return `<span class="gt-bar${cls}" data-act="g-sel" data-id="${r.id}"${tip} style="--a:${a};--b:${b}" aria-hidden="true">${est}${[...ticks].filter(([, x]) => !dated || x.crit || x.you).map(([s, x]) => `<i${x.crit ? ' class="c"' : ""} style="--s:${s - a}"></i>${x.you ? `<b style="--s:${s - a}"></b>` : ""}`).join("")}</span>${p90}`;
  };
  /** A part with an owner rule draws its preparation apart, so the move itself starts where the rule says. */
  const bars = (r: Row): string => {
    const p = prepFor(r);
    if (!p) return bar(r, r.tasks, "");
    return bar(r, r.tasks.filter((t) => p.prepIds.has(t.id)), " is-prep") + bar(r, r.tasks.filter((t) => !p.prepIds.has(t.id)), "");
  };

  let holder = holderOf(secs, o.sel);
  const rowHtml = (r: Row, i: number): Raw => {
    const you = r.tasks.some(isOwner);
    const mark = M.marks.get(r.id) ?? "";
    let toggle: Raw = html`<span class="gt-tog-sp" aria-hidden="true"></span>`;
    if (r.level === 0 && r.section.groups.length > 0) {
      const open = sectionOpen(r.section, o, adv, holder);
      toggle = html`<button type="button" class="gt-tog" data-act="g-tog" data-id="${r.id}" data-key="tog:${r.id}" aria-expanded="${open ? "true" : "false"}" aria-label="${open ? "Hide" : "Show"} the rows of ${r.label}">${icon(open ? "chevron-down" : "chevron-right", 14)}</button>`;
    } else if (r.level === 1 && r.group?.expandable) {
      const open = o.open.has(r.id);
      toggle = html`<button type="button" class="gt-tog" data-act="g-tog" data-id="${r.id}" data-key="tog:${r.id}" aria-expanded="${open ? "true" : "false"}" aria-label="${open ? "Hide" : "Show"} the ${plural(r.tasks.length, "task")} of ${r.label}">${icon(open ? "chevron-down" : "chevron-right", 14)}</button>`;
    }
    return html`<div class="gt-row lv-${r.level}${mark ? ` m-${mark}` : ""}${mark && mark !== "sel" && mark !== "in" ? " has-mark" : ""}${M.sel && !mark ? " is-dim" : ""}${you ? " has-you" : ""}" ${r.hue !== null ? raw(`data-w="${r.hue}"`) : ""} data-row="${r.id}"><div class="gt-label">${toggle}<button type="button" class="gt-name" data-act="g-sel" data-id="${r.id}" data-key="${r.id}" tabindex="${tabbable(r, i) ? "0" : "-1"}" aria-pressed="${r === M.sel ? "true" : "false"}" aria-label="${desc(r, mark)}" title="${name(r)}">${r.level === 0 && r.hue !== null ? raw('<span class="gt-dot" aria-hidden="true"></span>') : ""}<span class="gt-name-t">${r.level === 2 ? titleHtml(r.label) : r.label}</span>${adv && r.sub ? html`<span class="gt-sub">${r.sub}</span>` : ""}${badge(r, mark)}</button></div><div class="gt-track">${raw(bars(r))}</div></div>`;
  };

  const chainRows = [...new Set(S.chain.flatMap((t) => {
    const r = owner.get(t.id);
    return r ? [name(r)] : [];
  }))];
  // Tasks at work in each column: per step, or per calendar day while a task runs.
  const width = new Array<number>(count).fill(0);
  for (const p of P.values()) for (let i = p.a; i <= p.b && i <= count; i++) width[i - 1] = (width[i - 1] ?? 0) + 1;
  const peak = Math.max(1, ...width);
  const peakAt = width.indexOf(peak) + 1;
  const ownerTotal = S.tasks.filter(isOwner).length;
  const colName = (i: number): string => (dated ? dayText(today, dayAt(today, i)) : `Step ${i}`);
  const axisLabel = (i: number): string => {
    if (!dated) return (i % 5 === 0 || i === 1 ? String(i) : "") || String(i);
    const d = dayAt(today, i);
    // Months by name (January with its year), weeks by the Monday's day, so labels never run into each other.
    if (i === 1) return dayText(today, d);
    if (d.getDate() === 1) return d.getMonth() === 0 ? `${MONTHS[0]} ${d.getFullYear()}` : (MONTHS[d.getMonth()] ?? "");
    return d.getDay() === 1 && d.getDate() > 4 && i > 4 ? String(d.getDate()) : "";
  };
  const axis = join(Array.from({ length: count }, (_, k) => {
    const i = k + 1;
    const five = dated ? axisLabel(i) !== "" : i % 5 === 0 || i === 1;
    return html`<span class="gt-sn ${five ? "five" : ""}">${dated ? axisLabel(i) : String(i)}</span>`;
  }));
  const hist = join(width.map((n, i) => html`<span class="gt-h" style="--h:${(n / peak).toFixed(3)}" title="${colName(i + 1)}: ${plural(n, "task")}"></span>`));
  const fitsBy = dated ? S.tasks.filter((t) => (P.get(t.id)?.b ?? Infinity) <= yeIdx).length : 0;
  const lastEnd = Math.max(0, ...[...P.values()].map((p) => p.b));
  const lastTail = Math.max(0, ...[...P.values()].map((p) => p.c));

  const panel = (): Raw => {
    const { sel, up, down, selIds } = M;
    if (!sel || !up || !down) return raw("");
    const rowsWith = (ids: ReadonlySet<string>): Row[] => {
      const seen = new Map<string, Row>();
      for (const id of ids) {
        const r = owner.get(id);
        if (r && r !== sel && !r.tasks.every((t) => selIds.has(t.id))) seen.set(r.id, r);
      }
      return [...seen.values()];
    };
    const names = (rs: readonly Row[], none: string): Raw =>
      rs.length > 0
        ? html`<ul class="gt-links">${join(rs.slice(0, 12).map((r) => html`<li ${r.hue !== null ? raw(`data-w="${r.hue}"`) : ""}><span class="gt-dot" aria-hidden="true"></span><button type="button" class="btn-link" data-act="g-sel" data-id="${r.id}" data-push="1" data-key="p:${r.id}">${name(r)}</button><span class="muted sm">${rangeText(span(r.tasks))}</span></li>`))}${rs.length > 12 ? html`<li class="muted">and ${rs.length - 12} more</li>` : ""}</ul>`
        : html`<p class="muted">${none}</p>`;
    const [a, b] = span(sel.tasks);
    const you = sel.tasks.filter(isOwner).length;
    const upD = rowsWith(up.direct);
    const downD = rowsWith(down.direct);
    const upFar = rowsWith(up.all).filter((r) => !upD.includes(r)).length;
    const downFar = rowsWith(down.all).filter((r) => !downD.includes(r)).length;
    // Tasks in the same steps that neither wait for it nor are waited for by it.
    const parallel = S.tasks.filter((t) => !selIds.has(t.id) && !up.all.has(t.id) && !up.direct.has(t.id) && !down.all.has(t.id) && !down.direct.has(t.id) && (P.get(t.id)?.a ?? Infinity) <= b && (P.get(t.id)?.b ?? 0) >= a).length;
    const t0 = sel.level === 2 ? sel.tasks[0] : undefined;
    const p = prepFor(sel);
    const w = D.waveOf.get(sel.tasks[0]?.id ?? "");
    const sl = D.sliceOf.get(sel.tasks[0]?.id ?? "");
    return html`<div class="gt-sel-head"><h2>${name(sel)}</h2><button type="button" class="btn sm" data-act="g-sel" data-id="" data-key="g-clear">${icon("x", 14)}Clear</button></div>
      <p class="gt-sel-meta">${dated ? `Estimate: ${rangeText([a, b])}, 9 in 10 by ${dayText(today, dayAt(today, tail(sel.tasks)))}` : rangeText([a, b])} · ${plural(sel.tasks.length, "task")}${you > 0 ? html` · <span class="mp-you">${icon("person", 12)}${you} for you</span>` : ""} · ${plural(parallel, "other task")} ${dated ? "at work at the same time" : "in the same steps"} do not depend on it</p>
      ${p ? html`<p class="gt-prep">${icon("clock", 14)}<span>${prepText(p, story)}</span></p>` : ""}
      <div class="gt-sel-cols">
        <div class="gt-up"><h3>${icon("arrow-left", 14)}Waits for</h3>${names(upD, "Nothing. It can start in step 1.")}${upFar > 0 ? html`<p class="muted sm">and ${plural(upFar, "more bar")} further back</p>` : ""}</div>
        <div class="gt-down"><h3>${icon("arrow-right", 14)}Unlocks</h3>${names(downD, "Nothing waits for it.")}${downFar > 0 ? html`<p class="muted sm">and ${plural(downFar, "more bar")} later on</p>` : ""}</div>
      </div>
      ${adv && t0 ? html`<p class="gt-sel-links"><a class="btn sm" href="${hrefs.issue(t0)}">${icon("issue-open", 14)}Open the issue</a></p>` : ""}
      ${adv && sel.group && sel.level === 1 && o.by !== "part" && w && sl ? html`<p class="gt-sel-links"><a class="btn sm" href="${hrefs.map({ level: 2, wave: w.id, epic: sl.id })}">${icon("map", 14)}Open on the map</a></p>` : ""}`;
  };

  const legendItems = (): Raw => {
    const li = (cls: string, text: string): Raw => html`<li title="${text}"><span class="${cls}" aria-hidden="true"></span>${text}</li>`;
    return join([...(dated ? [li("lg-bar", "Estimated work in one group, first day to last"), li("lg-tail", "Light tail: 9 in 10 finish by its end (P90)"), li("lg-ye", "31 December")] : [li("lg-bar", "Work in one group, from its first step to its last"), li("lg-tick", "A step that holds work")]), li("lg-you", "Needs you"), ...(o.path ? [li("lg-path", "On the longest path")] : []), ...(rows.some((r) => prepFor(r)) ? [li("lg-prep", "Preparation that can start before its part")] : []), ...(M.sel ? [li("lg-up", "Waits for ←"), li("lg-down", "Unlocks →")] : [])]);
  };

  const seg = (label: string, on: boolean, k: string, v: string): Raw => html`<button type="button" class="btn-seg" data-act="g-set" data-k="${k}" data-v="${v}" data-key="set:${k}:${v}" aria-pressed="${on ? "true" : "false"}">${label}</button>`;
  const toolsHtml = (): Raw => {
    const allOpen = adv ? secs.every((s) => !o.shut.has(s.id)) : secs.filter((s) => s.groups.length > 0).every((s) => o.open.has(s.id));
    return html`<div class="gt-tools">
      ${sched ? html`<span class="gt-tool"><span class="muted sm">Show</span><span class="seg-btns">${seg("Dates", dated, "x", "dates")}${seg("Steps", !dated, "x", "steps")}</span></span>` : ""}
      ${adv ? html`<span class="gt-tool"><span class="muted sm">Rows</span><span class="seg-btns">${seg("By wave and epic", o.by === "wave", "by", "wave")}${seg("By repository", o.by === "repo", "by", "repo")}</span></span>` : ""}
      <span class="gt-tool"><span class="muted sm">Zoom</span><span class="seg-btns">${seg("Fit", !o.wide, "z", "fit")}${seg("Wide", o.wide, "z", "wide")}</span></span>
      ${secs.some((x) => x.groups.length > 0) ? html`<button type="button" class="btn sm" data-act="g-set" data-k="all" data-v="${allOpen ? "shut" : "open"}" data-ids="${secs.filter((x) => x.groups.length > 0).map((x) => x.id).join(",")}" data-key="set:all">${allOpen ? "Collapse all" : "Expand all"}</button>` : ""}
      <button type="button" class="btn sm" data-act="g-set" data-k="path" data-v="${o.path ? "0" : "1"}" data-key="set:path" aria-pressed="${o.path ? "true" : "false"}" title="The longest path runs through: ${chainRows.join(", ")}">${icon("graph", 14)}Longest path</button>
      ${ownerTotal > 0 ? html`<button type="button" class="btn sm" data-act="g-set" data-k="me" data-v="${o.me ? "0" : "1"}" data-key="set:me" aria-pressed="${o.me ? "true" : "false"}">${icon("person", 14)}Needs you</button>` : ""}
      <button type="button" class="btn sm" data-act="words" data-key="words" title="What the words on this page mean">${icon("question", 14)}Words</button>
    </div>`;
  };

  const body = html`<div class="container page-body gt-page">
    <header class="gt-head"><h1>What runs in parallel, and what waits for what</h1>
      ${dated
        ? html`<p class="gt-lead">Each bar is a group of work on the calendar, placed by an <strong>estimate</strong> of builder capacity, not a promise. Its light tail runs to the date that 9 in 10 estimates beat. Bars that overlap run in parallel. Select a bar to see what it waits for and what it unlocks.</p>`
        : html`<p class="gt-lead">Each bar is a group of work. Left to right are <strong>steps</strong>, not dates: everything in a step can run at the same time, once what it waits for is done. Bars that overlap can run in parallel. Select a bar to see what it waits for and what it unlocks.</p>`}
      <ul class="gt-key">
        ${dated
          ? html`<li><strong>${dayText(today, dayAt(today, lastEnd))}</strong> estimated finish, 9 in 10 by ${dayText(today, dayAt(today, lastTail))}</li>
        <li><strong>${fitsBy}</strong> of ${plural(S.tasks.length, "task")} estimated done by 31 December</li>`
          : html`<li><strong>${S.count}</strong> steps from the first task to the last</li>
        <li><strong>${peak}</strong> tasks at most in one step (step ${peakAt})</li>`}
        <li title="Through ${chainRows.join(", ")}"><strong>${S.chain.length}</strong> tasks on the longest path</li>
        ${ownerTotal > 0 ? html`<li><strong>${ownerTotal}</strong> tasks need you <span class="lg-you" aria-hidden="true"></span></li>` : ""}
      </ul>
      ${!story.written || adv ? "" : html`<p class="muted sm">The order of parts is your priority: when builders are scarce, earlier parts go first.</p>`}</header>
    ${toolsHtml()}
    <section class="gt-panel" aria-live="polite" aria-label="Selected bar" ${M.sel ? "" : raw("hidden")}>${panel()}</section>
    <ul class="gt-legend" aria-label="How to read the chart">${legendItems()}</ul>
    <p class="gt-keys muted sm">Use ↑ and ↓ to move between rows, Enter to select.</p>
    <div class="gt ${o.wide ? "is-wide" : ""} ${M.sel ? "has-sel" : ""} ${o.me ? "only-you" : ""} ${dated ? "is-dated" : ""}" style="--steps:${count};--rows:${rows.length}">
      <div class="gt-scroll" role="region" tabindex="0" aria-label="Chart: ${plural(rows.length, "row")} over ${dated ? plural(count, "day") : plural(count, "step")}">
        <div class="gt-axis"><div class="gt-label gt-axis-l"><span>${dated ? "Date" : "Step"}</span></div><div class="gt-track gt-nums">${axis}</div></div>
        <div class="gt-axis gt-axis-h"><div class="gt-label gt-axis-l"><span class="sm">${dated ? "Tasks at work" : "Tasks per step"}</span></div><div class="gt-track gt-hist" title="Most at once: ${peak} (${colName(peakAt)})">${hist}</div></div>
        <div class="gt-rows" style="height:calc(${rows.length} * var(--rh))"><div class="gt-win" style="top:calc(${win.s} * var(--rh))">${join(rows.slice(win.s, win.e).map((r, k) => rowHtml(r, win.s + k)))}</div>${dated && yeIdx <= count ? html`<div class="gt-ye" style="--x:${yeIdx}" aria-hidden="true"><span>31 Dec</span></div>` : ""}</div>
      </div>
    </div>
  </div>`;

  const rowH = (_root: HTMLElement): number => rowHeight;
  /** Draw rows s to e into the window. */
  const draw = (root: HTMLElement, from: number, to: number): void => {
    const w = root.querySelector<HTMLElement>(".gt-win");
    if (!w) return;
    win = { s: from, e: to };
    // A redraw must not drop keyboard focus: put it back on the same control when it is still drawn.
    const a = document.activeElement;
    const key = a instanceof HTMLElement && w.contains(a) ? a.dataset["key"] : undefined;
    w.style.top = `calc(${from} * var(--rh))`;
    w.innerHTML = join(rows.slice(from, to).map((r, k) => rowHtml(r, from + k))).value;
    labelBars(root);
    if (key) w.querySelector<HTMLElement>(`[data-key="${CSS.escape(key)}"]`)?.focus({ preventScroll: true });
  };
  /** Keep the window over the rows in view, with a margin, redrawing only when the view moves past it. */
  const follow = (root: HTMLElement, force: boolean): void => {
    // From the measurements fit() and the scroll handler keep, so a draw never forces a second layout.
    const rh = rowH(root);
    const first = Math.max(0, Math.floor((view.top - view.rowsTop) / rh));
    const seen = Math.ceil(view.height / rh) + 1;
    if (!force && first >= win.s && first + seen <= win.e) return;
    draw(root, Math.max(0, first - 15), Math.min(rows.length, first + seen + 15));
  };
  /** Bring a row and its bar into view, and optionally move focus to its name. */
  const reveal = (root: HTMLElement, id: string, focus: boolean): void => {
    const sc = root.querySelector<HTMLElement>(".gt-scroll");
    const i = rows.findIndex((r) => r.id === id);
    if (!sc || i < 0) return;
    const rh = rowH(root);
    const top = view.rowsTop + i * rh;
    if (top < view.top + 60 || top > view.top + view.height - 40) {
      view.top = Math.max(0, top - view.height / 3);
      sc.scrollTop = view.top;
    }
    follow(root, true);
    const row = root.querySelector<HTMLElement>(`.gt-row[data-row="${CSS.escape(id)}"]`);
    const bar = row?.querySelector<HTMLElement>(".gt-bar");
    const label = row?.querySelector<HTMLElement>(".gt-label")?.offsetWidth ?? 0;
    if (bar && (bar.offsetLeft < sc.scrollLeft + label || bar.offsetLeft > sc.scrollLeft + sc.clientWidth - 40)) sc.scrollLeft = Math.max(0, bar.offsetLeft - label - 16);
    if (!focus || !row) return;
    for (const n of root.querySelectorAll<HTMLElement>('.gt-name[tabindex="0"]')) n.tabIndex = -1;
    const name = row.querySelector<HTMLElement>(".gt-name");
    if (name) {
      name.tabIndex = 0;
      name.focus({ preventScroll: true });
    }
  };
  /** A new selection: marks are computed for every row, but only the rows in view are drawn again. */
  const select = (selId: string | null, focus: boolean): void => {
    M = marking(selId);
    const root = document.getElementById("main");
    if (!root) return;
    root.querySelector(".gt")?.classList.toggle("has-sel", M.sel !== null);
    follow(root, true);
    const p = root.querySelector<HTMLElement>(".gt-panel");
    if (p) {
      p.innerHTML = panel().value;
      p.hidden = M.sel === null;
    }
    const lg = root.querySelector(".gt-legend");
    if (lg) lg.innerHTML = legendItems().value;
    if (M.sel) reveal(root, M.sel.id, focus);
  };

  return {
    title: "Plan",
    body,
    after: (root) => {
      // The body already holds the first window; a later resize or scroll redraws only when the view leaves it.
      fit(root, () => follow(root, false));
      const sc = root.querySelector<HTMLElement>(".gt-scroll");
      let queued = false;
      sc?.addEventListener("scroll", () => {
        view.top = sc.scrollTop;
        if (queued) return;
        queued = true;
        requestAnimationFrame(() => {
          queued = false;
          follow(root, false);
        });
      }, { passive: true });
      // A name followed from the panel takes focus to its row, also when the page had to be drawn again.
      const focus = pendingFocus;
      pendingFocus = false;
      // After this frame, so it wins over the scroll position a re-render restores.
      const id = M.sel && (M.sel.id !== shownSel || focus) ? M.sel.id : null;
      if (id) requestAnimationFrame(() => reveal(root, id, focus));
      shownSel = M.sel?.id ?? null;
    },
    update: (next: Route) => {
      if (next.kind !== "plan") return false;
      // Everything but the grouping and the axis is patched in place: rows that open or close, the selection, the zoom,
      // the longest path and "Needs you". Only the window of rows in view is drawn again.
      const n = optsOf(next.params, adv);
      if (n.by !== o.by || n.x !== o.x) return false;
      const root = document.getElementById("main");
      const gt = root?.querySelector<HTMLElement>(".gt");
      if (!root || !gt) return false;
      const focus = pendingFocus;
      pendingFocus = false;
      const rowsChanged = !same({ ...n, wide: o.wide, path: o.path, me: o.me }, o) || (!adv && holderOf(secs, n.sel) !== holderOf(secs, o.sel));
      const zoomed = n.wide !== o.wide;
      o = n;
      if (rowsChanged) {
        rows = visibleRows(D, secs, o, adv);
        owner = ownerRows(rows);
        byId = new Map(rows.map((r) => [r.id, r]));
        holder = holderOf(secs, o.sel);
        gt.style.setProperty("--rows", String(rows.length));
        root.querySelector<HTMLElement>(".gt-rows")?.style.setProperty("height", `calc(${rows.length} * var(--rh))`);
        root.querySelector(".gt-scroll")?.setAttribute("aria-label", `Chart: ${plural(rows.length, "row")} over ${dated ? plural(count, "day") : plural(count, "step")}`);
      }
      gt.classList.toggle("is-wide", o.wide);
      gt.classList.toggle("only-you", o.me);
      const tl = root.querySelector(".gt-tools");
      if (tl) {
        const a = document.activeElement;
        const key = a instanceof HTMLElement && tl.contains(a) ? a.dataset["key"] : undefined;
        tl.outerHTML = toolsHtml().value;
        if (key) root.querySelector<HTMLElement>(`.gt-tools [data-key="${CSS.escape(key)}"]`)?.focus();
      }
      if (zoomed || rowsChanged) refit();
      select(n.sel, focus);
      shownSel = n.sel;
      return true;
    },
    keep: (next: Route) => next.kind === "plan",
    onKey: (e) => {
      if (e.key === "Escape" && M.sel) {
        location.replace(hrefOf({ ...o, sel: null }));
        return true;
      }
      const a = document.activeElement;
      if (!(a instanceof HTMLElement) || !a.classList.contains("gt-name")) return false;
      const keys: Readonly<Record<string, (i: number, n: number) => number>> = { ArrowDown: (i) => i + 1, ArrowUp: (i) => i - 1, Home: () => 0, End: (_, n) => n - 1 };
      const move = keys[e.key];
      if (!move) return false;
      const at = rows.findIndex((r) => r.id === a.closest<HTMLElement>(".gt-row")?.dataset["row"]);
      const to = rows[Math.max(0, Math.min(rows.length - 1, move(at, rows.length)))];
      const root = document.getElementById("main");
      if (to && root) reveal(root, to.id, true);
      return true;
    },
  };
}

// ---- fitting the steps to the width
let watcher: ResizeObserver | null = null;
/** The row height fit() last set, in px: read here, never from computed style. */
let rowHeight = 32;
/** The chart scroller's position and size, and where the rows start inside it: measured in one pass. */
const view = { top: 0, height: 600, rowsTop: 58 };
/** Measure the columns and row height again (after a zoom or a change of rows), without drawing. */
let refit = (): void => undefined;
let shownSel: string | null = null;
let pendingFocus = false;
function fit(root: HTMLElement, resized: () => void): void {
  watcher?.disconnect();
  const gt = root.querySelector<HTMLElement>(".gt");
  const sc = root.querySelector<HTMLElement>(".gt-scroll");
  const label = root.querySelector<HTMLElement>(".gt-label");
  if (!gt || !sc || !label) return;
  const steps = Number(gt.style.getPropertyValue("--steps")) || 1;
  const rowsEl = root.querySelector<HTMLElement>(".gt-rows");
  const set = (): void => {
    const room = sc.clientWidth - label.offsetWidth - 2;
    view.top = sc.scrollTop;
    view.height = sc.clientHeight;
    view.rowsTop = rowsEl?.offsetTop ?? view.rowsTop;
    const dates = gt.classList.contains("is-dated");
    const col = gt.classList.contains("is-wide") ? (dates ? 16 : 32) : Math.max(dates ? 3 : 5, Math.floor((room / steps) * 10) / 10);
    gt.style.setProperty("--col", `${col}px`);
    gt.classList.toggle("is-dense", !dates && (col < 18 || steps >= 30));
    // Few rows (the Simple default): taller rows fill the height the chart has, up to 48 px each.
    const n = Number(gt.style.getPropertyValue("--rows")) || 1;
    const free = Math.max(0, window.innerHeight - 140) / n;
    rowHeight = Math.max(32, Math.min(48, Math.floor(free)));
    gt.style.setProperty("--rh", `${rowHeight}px`);
    labelBars(root);
    if (!measuring) resized();
  };
  let measuring = false;
  refit = () => {
    measuring = true;
    set();
    measuring = false;
  };
  watcher = new ResizeObserver(() => set());
  watcher.observe(sc);
  set();
}

/** The room a label needs beyond its text, in px: the bar's border, the label's inset and padding, and some air. */
const LABEL_ROOM = 16;
/** Shows each in-bar word only where the whole word fits its bar, measured after layout. Reads every bar, then writes. */
function labelBars(root: HTMLElement): void {
  const labels = [...root.querySelectorAll<HTMLElement>(".gt-est")];
  for (const l of labels) l.hidden = false;
  const fits = labels.map((l) => {
    const text = document.createRange();
    text.selectNodeContents(l);
    return text.getBoundingClientRect().width + LABEL_ROOM <= (l.parentElement?.offsetWidth ?? 0);
  });
  labels.forEach((l, i) => {
    l.hidden = fits[i] !== true;
  });
}

/** Actions with data-act="g-…". The address is built here, from the current URL: rows carry only their id. */
export function planAction(act: string, el: HTMLElement): void {
  const route = parseHash(location.hash);
  if (route.kind !== "plan") return;
  const adv = advanced();
  const o = optsOf(route.params, adv);
  const id = el.dataset["id"] ?? "";
  if (act === "g-sel") {
    const next = { ...o, sel: id === "" || id === o.sel ? null : id };
    // Following a name in the panel is a step you may want to go back from; selecting a bar replaces.
    if (el.dataset["push"]) {
      pendingFocus = true;
      location.hash = hrefOf(next);
    } else location.replace(hrefOf(next));
    return;
  }
  if (act === "g-tog") {
    const sec = id.startsWith("s:") || id.startsWith("r:");
    if (adv) {
      location.hash = hrefOf(sec ? { ...o, shut: toggled(o.shut, id) } : { ...o, open: toggled(o.open, id) });
      return;
    }
    // Simple: a part shows open when listed in `open` or when it holds the selection; closing it clears that selection.
    const holds = o.sel !== null && (o.sel === id || o.sel.startsWith(`a:${id.slice(2)}:`));
    const isOpen = o.open.has(id) || holds;
    const open = new Set(o.open);
    if (isOpen) open.delete(id);
    else open.add(id);
    location.hash = hrefOf({ ...o, open, sel: isOpen && holds ? null : o.sel });
    return;
  }
  if (act !== "g-set") return;
  const k = el.dataset["k"];
  const v = el.dataset["v"];
  if (k === "by" && (v === "wave" || v === "repo")) location.hash = hrefOf({ ...o, by: v, shut: new Set(), open: new Set(), sel: null });
  else if (k === "z") location.hash = hrefOf({ ...o, wide: v === "wide" });
  else if (k === "path") location.hash = hrefOf({ ...o, path: v === "1" });
  else if (k === "me") location.hash = hrefOf({ ...o, me: v === "1" });
  else if (k === "x") location.hash = hrefOf({ ...o, x: v === "steps" ? "steps" : null });
  else if (k === "all") {
    const ids = (el.dataset["ids"] ?? "").split(",").filter(Boolean);
    if (adv) location.hash = hrefOf({ ...o, shut: v === "shut" ? new Set(ids) : new Set(), open: new Set() });
    else location.hash = hrefOf({ ...o, open: v === "open" ? new Set(ids) : new Set(), sel: v === "open" ? o.sel : null });
  }
}

/**
 * The plan address after the detail level changes: the selection moves to the row that holds it in the new mode
 * (task, then task group, then area, then part), and parameters the new mode does not have are dropped.
 */
export function planHrefFor(ctx: Pick<Ctx, "model" | "proposal" | "content" | "dataset">, params: URLSearchParams, from: "simple" | "advanced", to: "simple" | "advanced"): string {
  const D = mapData(ctx);
  const story = storyOf(ctx);
  const o = optsOf(params, from === "advanced");
  const fromSecs = sections(D, story, o.by);
  const toAdv = to === "advanced";
  const toSecs = sections(D, story, toAdv ? "wave" : "part");
  let sel: string | null = null;
  if (o.sel) {
    const holder = holderOf(fromSecs, o.sel);
    const task = o.sel.startsWith("t:") ? ctx.model.byId.get(o.sel.slice(2)) : (holder?.groups.find((g) => g.id === o.sel)?.tasks[0] ?? (holder?.id === o.sel ? null : undefined));
    if (holder && holder.id === o.sel && holder.wave) sel = toSecs.find((s) => s.wave === holder.wave)?.id ?? null;
    else if (task) {
      const sec = toSecs.find((s) => s.tasks.includes(task));
      const group = sec?.groups.find((g) => g.tasks.includes(task));
      sel = toAdv && o.sel.startsWith("t:") && group ? `t:${task.id}` : (group?.id ?? sec?.id ?? null);
    }
  }
  const open = toAdv ? new Set<string>() : new Set([...o.open].filter((id) => id.startsWith("s:")));
  const opened = toAdv && sel?.startsWith("t:") ? new Set(toSecs.flatMap((s) => s.groups.filter((g) => g.tasks.some((t) => `t:${t.id}` === sel)).map((g) => g.id))) : open;
  return hrefOf({ by: toAdv ? "wave" : "part", shut: new Set(), open: opened, sel, wide: o.wide, path: o.path, me: o.me, x: o.x });
}
