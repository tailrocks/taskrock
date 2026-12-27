import { dayAt, dayIndex, dayText, parseDay } from "../dates";
import { depths } from "../depths";

export const states = { blocked: "Blocked", "in-work": "In progress", planned: "Todo", done: "Done" };
export const histories = ["checked", "unavailable", "incomplete"] as const;
export const confidences = ["on-schedule", "at-risk", "goal-unproven"] as const;

interface Move {
  from: string;
  to: string;
  by: string;
  at: string;
  reason: string;
}

interface Finding {
  severity: "warning" | "error";
  rule: string;
  source: { file: string; line: number };
  message: string;
}

export interface Item {
  id: string;
  key: string;
  type: "Task" | "Project" | "Epic" | "Milestone";
  title: string;
  body: string;
  source: { file: string; line: number };
  repo: string | null;
  repos: string[];
  owners: string[];
  routing: Record<string, string>;
  status: keyof typeof states;
  confidence: string;
  deadline: string | null;
  started_at?: string | null;
  late: boolean;
  hold: string | null;
  moves: Move[];
  tracking_moves?: Move[];
  unsupported_engines?: string[];
  evidence: "witnessed" | "legacy" | null;
  seen: { by: string; at: string; proof: string } | null;
  parent: string | null;
  tracks: string | null;
  milestone: string | null;
  blocked_by: string[];
  blocks: string[];
  waiting_on: string[];
}
interface Counts {
  items: number;
  planned: number;
  in_work: number;
  blocked: number;
  done: number;
  late: number;
}

export interface Report {
  evaluated_at_unix_seconds: number;
  evaluated_at_subsec_nanos: number;
  history: typeof histories[number];
  findings?: Finding[];
  counts: { by_type: Record<Item["type"], Counts> };
  schema_version: number;
  complete: boolean;
  plan: { id: string; zone: string; cutoff: string | null; body: string };
  items: Item[];
}

const leapSecond = (value?: string | null) => value?.slice(17, 19) === "60";

export function instant(value: string) {
  return leapSecond(value) ? Date.parse(value.slice(0, 17) + "59" + value.slice(19)) + 1000 : Date.parse(value);
}

function displayTime(report: Report) {
  const formats = (timeZone: string, notice: string) => ({
    timeZone, notice,
    calendar: new Intl.DateTimeFormat("sv-SE", { timeZone, dateStyle: "short" }),
    clock: new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", minute: "2-digit" }),
  });
  if (leapSecond(report.plan.cutoff) || report.items.some(i =>
    leapSecond(i.deadline) || leapSecond(i.seen?.at) || leapSecond(i.started_at) ||
    [...i.moves, ...(i.tracking_moves ?? [])].some(m => leapSecond(m.from) || leapSecond(m.to) || leapSecond(m.at)))) {
    return formats("UTC", "Times are shown in UTC. Second 60 rolls over to the next minute.");
  }
  try {
    return formats(report.plan.zone, "");
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    return formats("UTC", `Times are shown in UTC because this browser does not recognize ${report.plan.zone}.`);
  }
}

export const open = (i: Item) => i.status !== "done";
export const atRisk = (i: Item) => open(i) && (i.late || i.status === "blocked" || i.confidence !== "on-schedule");
export const eventDate = (i: Item) => open(i) ? i.deadline : i.seen?.at ?? null;
export const due = (i: Item) => i.deadline ? instant(i.deadline) : Infinity;
export const legacy = (i: Item) => !open(i) && i.evidence === "legacy";
export const verified = (i: Item) => !open(i) && i.seen !== null && i.evidence === "witnessed";
export const actor = (value: string) => value.startsWith("agent:") ? `${value.slice(6)} (agent)` : value.replace(/^person:/, "");
export const owners = (i: Item) => i.owners.length ? i.owners : ["Unassigned"];
export const repos = (i: Item) => i.repo ? [i.repo, ...i.repos] : i.repos;
export const outcome = (i: Item) => i.body.match(/^## Outcome[ \t]*\r?\n([\s\S]*?)(?=^## |(?![\s\S]))/m)?.[1]?.trim() ?? "";
export const route = (i: Item) => i.type === "Project" ? `#/project/${i.key}` : `#/issue/${i.id}`;

function taskOrder(a: Item, b: Item) {
  if (open(a) !== open(b)) return open(a) ? -1 : 1;
  if (open(a)) return due(a) - due(b);
  const completed = (item: Item) => item.seen ? instant(item.seen.at) : -Infinity;
  return completed(b) - completed(a);
}

export class Snapshot {
  readonly byKey: Map<string, Item>;
  readonly steps: Map<string, number>;
  readonly tasks: Item[];
  readonly milestones: Item[];
  readonly projects: Item[];
  readonly today: string;
  readonly display: ReturnType<typeof displayTime>;

  readonly at: number;

  constructor(readonly report: Report) {
    if (report.schema_version !== 2 || report.complete !== true || !report.plan ||
        !histories.includes(report.history)) {
      throw new Error("Expected a complete version 2 report.");
    }
    const { evaluated_at_unix_seconds: seconds, evaluated_at_subsec_nanos: nanos } = report;
    this.at = seconds * 1000 + Math.floor(nanos / 1e6);
    if (!Number.isSafeInteger(seconds) || !Number.isInteger(nanos) || nanos < 0 || nanos >= 1e9 ||
        !Number.isFinite(new Date(this.at).getTime())) {
      throw new Error("Invalid report evaluation time.");
    }
    this.display = displayTime(report);
    this.today = this.day(this.at);
    const items = report.items;
    this.byKey = new Map(items.map(i => [i.key, i]));
    this.steps = depths(items, i => i.blocked_by.map(k => this.item(k)));
    this.tasks = items.filter(i => i.type === "Task").sort(taskOrder);
    const counts = report.counts.by_type.Task;
    const statusCount = (state: Item["status"]) => this.tasks.filter(i => i.status === state).length;
    if (counts.items !== this.tasks.length || counts.late !== this.tasks.filter(i => i.late).length ||
        counts.blocked !== statusCount("blocked") || counts.in_work !== statusCount("in-work") ||
        counts.planned !== statusCount("planned") || counts.done !== statusCount("done")) {
      throw new Error("Inconsistent report task counts.");
    }
    this.projects = items.filter(i => i.type === "Project");
    this.milestones = items.filter(i => i.type === "Milestone").sort((a, b) => due(a) - due(b));
  }

  item(key: string): Item {
    const item = this.byKey.get(key);
    if (!item) throw new Error(`Missing plan item ${key}`);
    return item;
  }

  ancestors(i: Item): Item[] {
    const path = [];
    while (i.parent) {
      i = this.item(i.parent);
      path.unshift(i);
    }
    return path;
  }

  leaves(root: Item): Item[] {
    return this.tasks.filter(i => this.ancestors(i).includes(root));
  }

  day(time: number) { return this.display.calendar.format(time); }
  label(day: string) { return dayText(parseDay(this.today), day); }
  when(value: string | null) {
    if (!value || value === "unscheduled") return "Unscheduled";
    const time = instant(value);
    return `${this.label(this.day(time))} · ${this.display.clock.format(time)}`;
  }

  dateText(i: Item) {
    if (open(i)) return this.when(i.deadline);
    return i.seen ? "Done " + this.when(i.seen.at) : "Done, date not recorded";
  }

  dayOffset(i: Item) {
    return this.offset(eventDate(i));
  }

  offset(date: string | null) {
    return date ? dayIndex(parseDay(this.today), this.day(instant(date))) - 1 : null;
  }

  dateLabel(offset: number) {
    const today = parseDay(this.today);
    return dayText(today, dayAt(today, offset + 1));
  }

  get held() {
    return this.tasks.filter(i => i.status === "blocked" && !i.waiting_on.length);
  }

  get blockerCount() {
    const causes = this.blockers(this.tasks).map(([i]) => i);
    return new Set([...causes, ...this.held]).size;
  }

  blockers(tasks: Item[]) {
    const waiting = new Map<Item, Set<Item>>();
    for (const task of tasks.filter(open)) {
      for (const key of task.waiting_on) {
        const cause = this.item(key);
        if (!waiting.has(cause)) waiting.set(cause, new Set());
        waiting.get(cause)!.add(task);
      }
    }
    return [...waiting].sort(([a, x], [b, y]) => y.size - x.size || due(a) - due(b));
  }

  private withinDay(i: Item) {
    if (!i.deadline) return false;
    const end = this.at + 86400000;
    const deadline = due(i);
    if (deadline !== end) return deadline < end;
    const fraction = i.deadline.match(/\.(\d+)/)?.[1] ?? "";
    return Number(fraction.padEnd(9, "0").slice(0, 9)) <= this.report.evaluated_at_subsec_nanos;
  }

  filters(i: Item): string[] {
    const cutoff = this.report.plan.cutoff;
    const flags: string[] = [i.status];
    const offset = this.dayOffset(i);
    if (open(i)) flags.push("open");
    if (open(i) && offset === 1) flags.push("tomorrow");
    if (open(i) && !i.late && offset !== null && offset >= 0 && offset < 7) flags.push("week");
    if (i.late) flags.push("late");
    if (open(i) && !i.late && this.withinDay(i)) flags.push("soon");
    if (open(i) && cutoff && due(i) < Infinity && due(i) > instant(cutoff)) flags.push("past");
    if (open(i) && !i.deadline) flags.push("unscheduled");
    if (legacy(i)) flags.push("legacy");
    if (verified(i)) flags.push("verified");
    if (i.confidence === "goal-unproven") flags.push("unproven");
    return flags;
  }
}
