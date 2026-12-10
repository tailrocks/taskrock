// Every headline number about the schedule, computed once, here. The overview, the plan chart header, the part chips and the
// part pages all read these: no page works a number out for itself, so no two pages can disagree. Pure: no DOM, no clock.
// The viewer's clock enters only as `now`, and only to say how old the estimate is.
//
// The estimate has two paces (owner decision D2): how fast coding agents build, and the accepted 0.5 day per task. Each number is
// computed for each pace, and nothing here picks one of them as "the" answer: a caller that wants a date or a count gets one per pace.
import { dayText, overallMilestone, parseDay, partMilestone, yearEnd } from "./dates";
import type { PaceT, PlanScheduleT, YearKind } from "./schema";
import { plural } from "./html";

/** An estimate older than this many days says it is out of date. */
export const MAX_AGE_DAYS = 5;

export interface FactsInput {
  readonly schedule: PlanScheduleT;
  /** Each part with the releases the proposal names for it, its tasks, and its tasks that only the owner can do. */
  readonly parts: readonly { readonly id: string; readonly releases: readonly string[]; readonly taskIds: readonly string[]; readonly ownerTaskIds: readonly string[] }[];
  /** Tasks the plan cuts, drops or merges away: they are never counted. */
  readonly cutIds: ReadonlySet<string>;
  /** Every task of the plan (its leaf issues), so the page can say how many the schedule leaves out. */
  readonly planTaskIds: ReadonlySet<string>;
  /** The viewer's clock. Only the estimate's age reads it. */
  readonly now: Date;
  /** Which estimate this is ("Baseline"); a second scenario can be added without touching any caller. */
  readonly scenario: string;
}

export interface PartFacts {
  /** The part's tasks that agents build, and how many of them are done by 31 December in a typical run. The parts' counts add up to the headline. */
  readonly tasks: number;
  readonly done: number;
  /** Tasks of this part that do not finish by 31 December in a typical run. */
  readonly leftoverTasks: number;
  /** How many of `tasks` stand for tasks that are not written yet (counted from an epic's estimate); 0 when none. */
  readonly estimated: number;
  /** "272 of 273 tasks by 31 Dec", with "(21 estimated)" after it when some of them are estimated. */
  readonly chip: string;
  /** For the chip's colour: all, some or none done by year end. */
  readonly kind: Exclude<YearKind, "now">;
  /** When the part's last task finishes: the typical run, and the date 9 in 10 runs beat. */
  readonly finish: { readonly p50: string; readonly p90: string } | null;
}

/** Everything the schedule says at one pace. */
export interface PaceFacts {
  readonly id: string;
  /** "If agents build at full speed". */
  readonly label: string;
  /** "Full speed": for a chip, where the long label does not fit. */
  readonly short: string;
  /** Tasks done by 31 December in a typical run, and in the 10th and 90th percentile runs. */
  readonly doneByYearEnd: number | null;
  readonly doneLow: number | null;
  readonly doneHigh: number | null;
  /** When everything is finished: the run-level typical date and the date 9 in 10 runs beat. */
  readonly finish: { readonly p50: string; readonly p90: string } | null;
  /** One sentence on when it all finishes at this pace. */
  readonly finishText: string;
  /** How many tasks the year-end count includes that are not written yet; 0 when none. */
  readonly doneEstimated: number;
  /** "655 of 704 tasks done by 31 December", with "(210 estimated)" after it when some of them are estimated. */
  readonly yearText: string;
  /** When the typical run starts building. */
  readonly startsAt: string | null;
  readonly parts: ReadonlyMap<string, PartFacts>;
  /** When the owner's first answers are due to be given at this pace, and when the last one arrives (an external gate). */
  readonly ownerActBy: string | null;
  readonly answerArrivesBy: { readonly p50: string; readonly p90: string } | null;
}

export interface ScheduleFacts {
  readonly scenario: string;
  /** The day the estimate was made. */
  readonly anchor: Date;
  /** Where the calendar starts: the day the estimate was made, or the first task's day when that is earlier. Never the viewer's clock. */
  readonly start: Date;
  readonly madeOn: string;
  readonly ageDays: number;
  readonly outOfDate: boolean;
  /** Tasks the agents build: the one denominator every page uses. It includes the estimated ones. */
  readonly schedulable: number;
  /** Of `schedulable`, the tasks that are not written yet: an epic's estimate stands in for them. 0 when the plan has none. */
  readonly estimated: number;
  /** The epics those tasks stand for. */
  readonly estimatedEpics: number;
  /** Tasks only the owner can do. */
  readonly owner: number;
  /** Tasks of the plan that the schedule leaves out (cut, merged or conditional): said wherever the count is. */
  readonly unscheduled: number;
  /** Every task of the plan. */
  readonly planTasks: number;
  /** One entry per pace, in the order they are shown. Neither is the answer. */
  readonly paces: readonly PaceFacts[];
  /** The lowest and highest of the paces' year-end counts, or null when a pace gives none. */
  readonly range: { readonly low: number; readonly high: number } | null;
  /** "Between 197 and 655 of 704 tasks done by 31 December, depending on the pace." */
  readonly rangeText: string;
  /** "914 tasks for agents (210 estimated), 10 for you, 16 not scheduled (cut, merged or conditional)". */
  readonly basis: string;
  readonly yearEnd: Date;
}

const DAY = 86_400_000;
const midnight = (d: Date): number => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
const fmt = (n: number): string => n.toLocaleString("en-US");
/** " (210 estimated)": what a count says when some of it stands for tasks not written yet; nothing when none. */
const estimatedNote = (n: number): string => (n > 0 ? ` (${fmt(n)} estimated)` : "");

/**
 * Each part's tasks done by 31 December, as whole tasks that add up to the headline. The scheduler gives each part's share of its tasks
 * done in a typical run; the shares times the part's tasks are scaled to the headline and rounded by largest remainder, so the parts
 * never add up to more or less than the total on the page. A schedule with no shares is counted from the typical end of each task.
 */
function partCounts(i: FactsInput, p: PaceT, endKey: string, headline: { readonly p50: number; readonly of: number } | null): Map<string, PartFacts> {
  const rows = i.parts.flatMap((x) => {
    const given = p.parts[x.id];
    const mine = x.taskIds.filter((id) => !i.cutIds.has(id) && !x.ownerTaskIds.includes(id) && p.tasks[id]?.agent !== false && p.tasks[id] !== undefined);
    const tasks = given ? given.tasks : mine.length;
    if (tasks === 0) return [];
    const share = given ? given.share : mine.filter((id) => (p.tasks[id]?.end.slice(0, 10) ?? "") <= endKey).length / tasks;
    return [{ id: x.id, tasks, estimated: given?.estimated ?? 0, want: Math.min(1, Math.max(0, share)) * tasks }];
  });
  const sum = rows.reduce((n, r) => n + r.want, 0);
  // The parts' tasks are the headline's tasks when they add up to its denominator: then the parts add up to its count. Otherwise they are counted as they are.
  const target = headline !== null && sum > 0 && rows.reduce((n, r) => n + r.tasks, 0) === headline.of ? headline.p50 : Math.round(sum);
  const scaled = rows.map((r) => ({ ...r, want: sum > 0 ? Math.min(r.tasks, (r.want * target) / sum) : 0 }));
  const done = new Map(scaled.map((r) => [r.id, Math.floor(r.want)] as const));
  let left = target - [...done.values()].reduce((n, v) => n + v, 0);
  for (const r of [...scaled].sort((a, b) => b.want - Math.floor(b.want) - (a.want - Math.floor(a.want)) || a.id.localeCompare(b.id))) {
    if (left <= 0) break;
    if ((done.get(r.id) ?? 0) < r.tasks) {
      done.set(r.id, (done.get(r.id) ?? 0) + 1);
      left--;
    }
  }
  const out = new Map<string, PartFacts>();
  for (const r of rows) {
    const n = done.get(r.id) ?? 0;
    const m = partMilestone(p, r.id);
    out.set(r.id, { tasks: r.tasks, done: n, leftoverTasks: r.tasks - n, estimated: r.estimated, chip: `${n} of ${plural(r.tasks, "task")} by 31 Dec${estimatedNote(r.estimated)}`, kind: n === r.tasks ? "fits" : n === 0 ? "later" : "stretch", finish: m ? { p50: m.p50, p90: m.p90 } : null });
  }
  return out;
}

function paceFacts(i: FactsInput, p: PaceT, anchor: Date, endKey: string): PaceFacts {
  const all = overallMilestone(p);
  const done = p.doneByYearEnd;
  const estimated = done?.ofEstimated ?? 0;
  const finish = p.finish ?? (all ? { p50: all.p50, p90: all.p90 } : null);
  const parts = partCounts(i, p, endKey, done ? { p50: Math.round(done.p50), of: done.of } : null);
  // The first part made only of the owner's tasks is the ask: the owner acts by its milestone, and the answers of an outside party come later.
  const first = i.parts.find((x) => x.taskIds.length > 0 && x.taskIds.every((id) => x.ownerTaskIds.includes(id)));
  const own = first ? partMilestone(p, first.id) : null;
  const answers = first ? p.milestones.find((m) => m.wave === first.id && m.release !== null && /answers?$/i.test(m.release)) : undefined;
  return {
    id: p.id,
    label: p.label,
    short: p.short,
    doneByYearEnd: done?.p50 ?? null,
    doneLow: done?.p10 !== null && done?.p10 !== undefined ? Math.round(done.p10) : null,
    doneHigh: done?.p90 !== null && done?.p90 !== undefined ? Math.round(done.p90) : null,
    finish,
    finishText: finish ? `Everything finishes about ${dayText(anchor, finish.p50)}, 9 in 10 by ${dayText(anchor, finish.p90)}${estimated > 0 ? ` (estimated: ${fmt(estimated)} of its tasks are not written yet)` : ""}.` : "",
    doneEstimated: estimated,
    yearText: done ? `${fmt(done.p50)} of ${fmt(done.of)} tasks done by 31 December${estimatedNote(estimated)}` : "",
    startsAt: p.startsAt,
    parts,
    ownerActBy: own ? own.p50 : null,
    answerArrivesBy: answers ? { p50: answers.p50, p90: answers.p90 } : null,
  };
}

export function scheduleFacts(i: FactsInput): ScheduleFacts {
  const s = i.schedule;
  const anchor = parseDay(s.generated);
  const end = yearEnd(anchor);
  const endKey = `${end.getFullYear()}-12-31`;
  const paces = s.paces.map((p) => paceFacts(i, p, anchor, endKey));
  const counts = paces.flatMap((p) => (p.doneByYearEnd === null ? [] : [p.doneByYearEnd]));
  const of = s.paces.flatMap((p) => (p.doneByYearEnd === null ? [] : [p.doneByYearEnd.of]))[0] ?? 0;
  const live = new Set(s.paces.flatMap((p) => Object.keys(p.tasks).filter((id) => !i.cutIds.has(id))));
  const owner = new Set(i.parts.flatMap((p) => p.ownerTaskIds).filter((id) => !i.cutIds.has(id))).size;
  const schedulable = of > 0 ? of : Math.max(0, live.size - owner);
  // The tasks that are not written yet are in the schedule and not in the plan: they are counted on the schedule's side only.
  const estimated = Math.max(0, ...s.paces.map((p) => p.doneByYearEnd?.ofEstimated ?? 0), s.estimate?.tasks ?? 0);
  const planTasks = i.planTaskIds.size;
  const unscheduled = Math.max(0, planTasks + estimated - schedulable - owner);
  const range = counts.length > 0 && counts.length === paces.length ? { low: Math.min(...counts), high: Math.max(...counts) } : null;
  const firstStart = s.paces.flatMap((p) => Object.values(p.tasks).map((t) => t.start)).sort()[0];
  const start = firstStart !== undefined && parseDay(firstStart) < anchor ? parseDay(firstStart) : anchor;
  const ageDays = Math.round((midnight(i.now) - midnight(anchor)) / DAY);
  const rangeText = !range
    ? ""
    : range.low === range.high
      ? `${fmt(range.high)} of ${fmt(schedulable)} tasks done by 31 December.`
      : `Between ${fmt(range.low)} and ${fmt(range.high)} of ${fmt(schedulable)} tasks done by 31 December, depending on the pace.`;
  return {
    scenario: i.scenario,
    anchor,
    start,
    madeOn: dayText(anchor, anchor),
    ageDays,
    outOfDate: ageDays > MAX_AGE_DAYS,
    schedulable,
    estimated,
    estimatedEpics: s.estimate?.epics ?? 0,
    owner,
    unscheduled,
    planTasks,
    paces,
    range,
    rangeText,
    basis: `${fmt(schedulable)} tasks for agents${estimatedNote(estimated)}, ${owner} for you${unscheduled > 0 ? `, ${fmt(unscheduled)} not scheduled (cut, merged or conditional)` : ""}`,
    yearEnd: end,
  };
}

/** The sentence under the age line: when the estimate was made, and the warning when it is old. */
export const ageText = (f: ScheduleFacts): string => (f.outOfDate ? `Estimate made ${f.madeOn}. This estimate is out of date: regenerate it.` : `Estimate made ${f.madeOn}.`);
