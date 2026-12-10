// The cut simulator: untick a part and see what goes with it. A cut leaves out the tasks of the unticked parts and every task that waits for
// them, however far down. What that changes is read from the scheduler's own typical run, task by task (schedule.json), and never worked out
// again here: there is no second scheduler. The page says "without re-planning": the tasks that stay keep the dates the scheduler gave them,
// so a cut never pulls a date earlier; it only takes the last task away when the last task is cut.
import type { PartFacts } from "./facts";
import type { PaceT } from "./schema";

/** What the cut needs of one task. */
export interface CutTask {
  readonly id: string;
  /** The tasks this one waits for. */
  readonly needs: readonly string[];
}

export interface CutGraph {
  readonly tasks: ReadonlyMap<string, CutTask>;
  /** The tasks that wait for each task: the reverse of `needs`. */
  readonly unlocks: ReadonlyMap<string, readonly string[]>;
}

export const cutGraph = (tasks: readonly CutTask[]): CutGraph => {
  const unlocks = new Map<string, string[]>();
  for (const t of tasks) for (const b of t.needs) unlocks.set(b, [...(unlocks.get(b) ?? []), t.id]);
  return { tasks: new Map(tasks.map((t) => [t.id, t])), unlocks };
};

/** The tasks that cannot be built once `cut` is gone: everything that waits for a cut task, however far down. `cut` itself is not in the result. */
export function dependents(g: CutGraph, cut: ReadonlySet<string>): Set<string> {
  const out = new Set<string>();
  const queue = [...cut];
  while (queue.length > 0) {
    const id = queue.pop();
    if (id === undefined) continue;
    for (const next of g.unlocks.get(id) ?? []) {
      if (cut.has(next) || out.has(next)) continue;
      out.add(next);
      queue.push(next);
    }
  }
  return out;
}

/** What a cut changes at one pace: only differences, each between the scheduler's run with the cut tasks left out and the whole run. */
export interface CutDelta {
  /** Whole days the last task ends sooner (0 when it does not). */
  readonly daysSooner: number;
  /** Agent tasks that are not built any more. */
  readonly tasksFewer: number;
  /** Change in the tasks done by 31 December (zero or negative: finished work that is cut no longer counts). */
  readonly doneDelta: number;
}

export interface CutInput {
  readonly pace: PaceT;
  /** The parts, with the tasks each holds and the ones among them that only the owner can do. */
  readonly parts: readonly { readonly id: string; readonly taskIds: readonly string[]; readonly ownerTaskIds: readonly string[] }[];
  /** Tasks the schedule leaves out on purpose (cut, conditional): the headline does not count them either. */
  readonly cutIds: ReadonlySet<string>;
  /** What each part counts at this pace: the headline's own numbers. */
  readonly partFacts: ReadonlyMap<string, PartFacts>;
  /** The tasks that disappear: the unticked parts and what waits for them. */
  readonly gone: ReadonlySet<string>;
  /** The last day counted as this year, "YYYY-12-31". */
  readonly yearEnd: string;
}

const day = (iso: string): string => iso.slice(0, 10);
const DAY_MS = 86_400_000;

/**
 * The difference a cut makes at one pace. The tasks counted are the headline's: those the agents build and the schedule has, not the owner's
 * and not the ones the schedule leaves out. A part that goes whole counts as the part's own numbers (PartFacts: the parts add up to the
 * headline); a part that loses only some tasks (they waited for a cut part) counts those tasks, and the ones done by 31 December in the
 * same share of the part's own count.
 */
export function cutDelta(i: CutInput): CutDelta {
  const endOf = (id: string): string => day(i.pace.tasks[id]?.end ?? "");
  let tasksFewer = 0;
  let doneDelta = 0;
  let lastAll = "";
  let lastKept = "";
  for (const part of i.parts) {
    const mine = part.taskIds.filter((id) => !i.cutIds.has(id) && !part.ownerTaskIds.includes(id) && i.pace.tasks[id]?.agent !== false && i.pace.tasks[id] !== undefined);
    const removed = mine.filter((id) => i.gone.has(id));
    for (const id of mine) {
      if (endOf(id) > lastAll) lastAll = endOf(id);
      if (!i.gone.has(id) && endOf(id) > lastKept) lastKept = endOf(id);
    }
    if (removed.length === 0) continue;
    const facts = i.partFacts.get(part.id);
    const rawDone = (ids: readonly string[]): number => ids.filter((id) => endOf(id) <= i.yearEnd).length;
    if (facts && removed.length === mine.length) {
      tasksFewer += facts.tasks;
      doneDelta -= facts.done;
    } else {
      tasksFewer += removed.length;
      const share = rawDone(mine) > 0 ? rawDone(removed) / rawDone(mine) : 0;
      doneDelta -= facts ? Math.round(facts.done * share) : rawDone(removed);
    }
  }
  const sooner = lastAll !== "" && lastKept !== "" ? Math.round((Date.parse(`${lastAll}T00:00:00Z`) - Date.parse(`${lastKept}T00:00:00Z`)) / DAY_MS) : 0;
  return { daysSooner: Math.max(0, sooner), tasksFewer, doneDelta };
}
