import { dayAt, dayIndex, dayText, parseDay } from "../dates";
import { depths } from "../depths";

export const states = { blocked: "Blocked", "in-work": "In progress", planned: "Todo", done: "Done" };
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
  moves: { from: string; to: string; by: string; at: string; reason: string }[];
  seen: { by: string; at: string; proof: string } | null;
  parent: string | null;
  tracks: string | null;
  milestone: string | null;
  blocked_by: string[];
  blocks: string[];
  waiting_on: string[];
}
export interface Report {
  schema_version: number;
  complete: boolean;
  plan: { id: string; zone: string; cutoff: string | null; body: string };
  items: Item[];
}

export const open = (i: Item) => i.status !== "done";
export const eventDate = (i: Item) => open(i) ? i.deadline : i.seen?.at ?? null;
export const due = (i: Item) => i.deadline ? Date.parse(i.deadline) : Infinity;
export const legacy = (i: Item) => !open(i) && i.seen?.by === "legacy:unknown";
export const verified = (i: Item) => !open(i) && i.seen !== null && !legacy(i);
export const actor = (value: string) => value.startsWith("agent:") ? `${value.slice(6)} (agent)` : value.replace(/^person:/, "");
export const owners = (i: Item) => i.owners.length ? i.owners : ["Unassigned"];
export const repos = (i: Item) => i.repo ? [i.repo, ...i.repos] : i.repos;
export const outcome = (i: Item) => i.body.match(/^## Outcome[ \t]*\r?\n([\s\S]*?)(?=^## |(?![\s\S]))/m)?.[1]?.trim() ?? "";
export const route = (i: Item) => i.type === "Project" ? `#/project/${i.key}` : `#/issue/${i.id}`;

function taskOrder(a: Item, b: Item) {
  if (open(a) !== open(b)) return open(a) ? -1 : 1;
  if (open(a)) return due(a) - due(b);
  const completed = (item: Item) => item.seen ? Date.parse(item.seen.at) : -Infinity;
  return completed(b) - completed(a);
}

export class Snapshot {
  readonly byKey: Map<string, Item>;
  readonly steps: Map<string, number>;
  readonly tasks: Item[];
  readonly milestones: Item[];
  readonly projects: Item[];
  readonly today: string;
  private readonly calendar: Intl.DateTimeFormat;
  private readonly clock: Intl.DateTimeFormat;

  constructor(readonly report: Report, readonly at: number) {
    if (report.schema_version !== 1 || !report.complete || !report.plan || !Number.isFinite(at)) {
      throw new Error("Expected a complete version 1 report and its evaluation time.");
    }
    const timeZone = report.plan.zone;
    this.calendar = new Intl.DateTimeFormat("sv-SE", { timeZone, dateStyle: "short" });
    this.clock = new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", minute: "2-digit" });
    this.today = this.day(at);
    const items = report.items;
    this.byKey = new Map(items.map(i => [i.key, i]));
    this.steps = depths(items, i => i.blocked_by.map(k => this.item(k)));
    this.tasks = items.filter(i => i.type === "Task").sort(taskOrder);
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

  day(time: number) { return this.calendar.format(time); }
  label(day: string) { return dayText(parseDay(this.today), day); }
  when(value: string | null) {
    if (!value || value === "unscheduled") return "Unscheduled";
    const time = Date.parse(value);
    return `${this.label(this.day(time))} · ${this.clock.format(time)}`;
  }

  dateText(i: Item) {
    if (open(i)) return this.when(i.deadline);
    return i.seen ? "Done " + this.when(i.seen.at) : "Done, date not recorded";
  }

  dayOffset(i: Item) {
    return this.offset(eventDate(i));
  }

  offset(date: string | null) {
    return date ? dayIndex(parseDay(this.today), this.day(Date.parse(date))) - 1 : null;
  }

  dateLabel(offset: number) {
    const today = parseDay(this.today);
    return dayText(today, dayAt(today, offset + 1));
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

  filters(i: Item): string[] {
    const cutoff = this.report.plan.cutoff;
    const flags: string[] = [i.status];
    const offset = this.dayOffset(i);
    if (open(i)) flags.push("open");
    if (open(i) && offset === 1) flags.push("tomorrow");
    if (open(i) && !i.late && offset !== null && offset >= 0 && offset < 7) flags.push("week");
    if (i.late) flags.push("late");
    if (open(i) && due(i) >= this.at && due(i) <= this.at + 86400000) flags.push("soon");
    if (open(i) && cutoff && due(i) < Infinity && due(i) > Date.parse(cutoff)) flags.push("past");
    if (open(i) && !i.deadline) flags.push("unscheduled");
    if (legacy(i)) flags.push("legacy");
    if (verified(i)) flags.push("verified");
    if (i.confidence === "goal-unproven") flags.push("unproven");
    return flags;
  }
}
