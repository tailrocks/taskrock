// Calendar days for the schedule (schedule.json): parsing, positions on the chart, words, and what fits by 31 December.
// Pure: `today` is passed in, so tests pin it. Days are local calendar days; a day index counts from today (1 = today).
import type { PaceMilestoneT, YearKind } from "./schema";

export const parseDay = (s: string): Date => {
  const [y = 1970, m = 1, d = 1] = s.slice(0, 10).split("-").map(Number);
  return new Date(y, m - 1, d);
};
const midnight = (d: Date): Date => new Date(d.getFullYear(), d.getMonth(), d.getDate());
/** Whole days from `a` to `b`; rounding absorbs daylight-saving hours. */
const days = (a: Date, b: Date): number => Math.round((midnight(b).getTime() - midnight(a).getTime()) / 86_400_000);
/** Column of a day on the chart: 1 is the chart's first day. A day before it is below 1: callers start the chart early enough, nothing is moved silently. */
export const dayIndex = (start: Date, day: string): number => days(start, parseDay(day)) + 1;
export const dayAt = (today: Date, index: number): Date => new Date(today.getFullYear(), today.getMonth(), today.getDate() + index - 1);
/** Month names, written out: Intl formatting costs far more than a chart with hundreds of day labels can pay. */
export const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;
/** "Dec 18", or "Jan 20, 2027" outside this year. */
export const dayText = (today: Date, d: Date | string): string => {
  const x = typeof d === "string" ? parseDay(d) : d;
  return `${MONTHS[x.getMonth()] ?? ""} ${x.getDate()}${x.getFullYear() !== today.getFullYear() ? `, ${x.getFullYear()}` : ""}`;
};
/** 31 December of this year: the owner's goal date. */
export const yearEnd = (today: Date): Date => new Date(today.getFullYear(), 11, 31);

/** Where a milestone stands against 31 December: by P90 it fits; by P50 it is a stretch; else it comes after. */
export function kindOf(today: Date, m: { readonly p50: string; readonly p90: string }): Exclude<YearKind, "now"> {
  const end = yearEnd(today).getTime();
  return parseDay(m.p90).getTime() <= end ? "fits" : parseDay(m.p50).getTime() <= end ? "stretch" : "later";
}

type Milestone = PaceMilestoneT;
/** What the milestone helpers read of a pace: its list of milestones. */
interface Milestones {
  readonly milestones: readonly Milestone[];
}
/** A part's own milestone: no release, or a release named like the part. */
const isPartLevel = (m: Milestone): boolean => m.release === null || m.release === m.wave;
/** The milestone for a part: its own, else its latest release's. */
export function partMilestone(s: Milestones, wave: string): Milestone | null {
  const own = s.milestones.filter((m) => m.wave === wave);
  return own.find(isPartLevel) ?? [...own].sort((a, b) => a.p90.localeCompare(b.p90)).at(-1) ?? null;
}
/** The whole plan's estimate, when the scheduler gives one ("ALL"), else the latest part. */
export const overallMilestone = (s: Milestones): Milestone | null => s.milestones.find((m) => m.wave === "ALL") ?? [...s.milestones].sort((a, b) => a.p90.localeCompare(b.p90)).at(-1) ?? null;
