// The decision queue: the owner's gates (tasks only the owner can do), each with how many tasks it holds up, the biggest first.
// "Holds up" is every task that waits for the gate, however far down the chain, because none of them can start before it is done.
import { isOwner, type MapData } from "./mapdata";
import type { Issue } from "./model";
import type { PlanScheduleT } from "./schema";

export interface Gate {
  readonly task: Issue;
  /** Tasks that wait for this gate directly. */
  readonly direct: number;
  /** Every task that waits for it, directly or through other tasks. */
  readonly total: number;
}

/** Every task that waits for `task`, directly and at any distance (the task itself is not counted). */
function heldSet(D: Pick<MapData, "unlocks">, task: Issue): ReadonlySet<string> {
  const first = D.unlocks(task);
  const seen = new Set<string>(first.map((t) => t.id));
  const queue = [...first];
  while (queue.length > 0) {
    const t = queue.pop();
    if (!t) continue;
    for (const x of D.unlocks(t)) {
      if (x.id === task.id || seen.has(x.id)) continue;
      seen.add(x.id);
      queue.push(x);
    }
  }
  return seen;
}

/** The tasks that wait for `task`, directly and at any distance (the task itself is not counted). */
export function heldUp(D: Pick<MapData, "unlocks">, task: Issue): { readonly direct: number; readonly total: number } {
  return { direct: D.unlocks(task).length, total: heldSet(D, task).size };
}

/**
 * The day the schedule needs the owner's answer: the first day a task that waits for it starts, at the pace that starts it soonest
 * (or the day the answer is due, for a gate nothing waits for). Null without a schedule. It is the date the estimate assumes, not a promise.
 */
export function neededBy(D: Pick<MapData, "unlocks">, sched: PlanScheduleT | null, task: Issue): string | null {
  if (!sched) return null;
  const held = heldSet(D, task);
  let best: string | null = null;
  for (const p of sched.paces) {
    const starts = [...held].flatMap((id) => (p.tasks[id] ? [p.tasks[id].start.slice(0, 10)] : [])).sort();
    const day = starts[0] ?? p.tasks[task.id]?.end.slice(0, 10) ?? null;
    if (day !== null && (best === null || day < best)) best = day;
  }
  return best;
}

/** Every owner task, sorted by how many tasks it holds up (most first); ties by direct count, then plan order. */
export function gatesOf(D: Pick<MapData, "unlocks" | "steps">): Gate[] {
  return D.steps.tasks
    .filter(isOwner)
    .map((task): Gate => ({ task, ...heldUp(D, task) }))
    .sort((a, b) => b.total - a.total || b.direct - a.direct || a.task.order - b.task.order);
}
