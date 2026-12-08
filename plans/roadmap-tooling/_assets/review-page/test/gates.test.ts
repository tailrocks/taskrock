// The decision queue on small graphs whose answers can be read off the page: the date an answer is needed, and the tasks it holds up.
import { describe, expect, test } from "bun:test";
import { gatesOf, heldUp, neededBy } from "../src/gates";
import type { MapData } from "../src/mapdata";
import type { Issue } from "../src/model";
import type { PlanScheduleT } from "../src/schema";

const task = (id: string, order: number, agent = "Sonnet"): Issue => ({ id, order, agent }) as unknown as Issue;
/** A graph from "from -> to" edges: `unlocks(x)` is every `to` of an edge that starts at x. */
function graph(tasks: readonly Issue[], edges: readonly (readonly [string, string])[]): Pick<MapData, "unlocks" | "steps"> {
  const byId = new Map(tasks.map((t) => [t.id, t]));
  return { unlocks: (t) => edges.filter(([from]) => from === t.id).flatMap(([, to]) => byId.get(to) ?? []), steps: { tasks: [...tasks] } as unknown as MapData["steps"] };
}
const pace = (starts: Record<string, string>): PlanScheduleT["paces"][number] =>
  ({ id: "p", label: "p", short: "p", tasks: Object.fromEntries(Object.entries(starts).map(([id, day]) => [id, { start: day, end: day, p90end: day }])), parts: {}, milestones: [], doneByYearEnd: null, finish: null, startsAt: null, mLaneDays: null }) as PlanScheduleT["paces"][number];
const schedule = (...paces: PlanScheduleT["paces"]): PlanScheduleT => ({ generated: "2026-12-08", notes: [], rangeNote: null, accounts: [], paces }) as PlanScheduleT;

describe("the day an answer is needed", () => {
  const gate = task("gate", 0, "Owner");
  const next = task("next", 1);
  const later = task("later", 2);
  const G = graph([gate, next, later], [["gate", "next"], ["next", "later"]]);

  test("with two paces it is the soonest start of anything that waits, never the latest", () => {
    const fast = pace({ gate: "2026-12-10", next: "2027-01-15", later: "2027-02-01" });
    const slow = pace({ gate: "2026-12-10", next: "2027-02-10", later: "2027-03-01" });
    expect(neededBy(G, schedule(fast, slow), gate)).toBe("2027-01-15");
    expect(neededBy(G, schedule(slow, fast), gate)).toBe("2027-01-15");
  });
  test("it looks at everything that waits at any distance, not only the next task", () => {
    expect(neededBy(G, schedule(pace({ gate: "2026-12-10", next: "2027-03-01", later: "2027-01-20" })), gate)).toBe("2027-01-20");
  });
  test("a gate nothing waits for is needed the day it is due; without a schedule there is no date", () => {
    const alone = task("alone", 3, "Owner");
    expect(neededBy(graph([alone], []), schedule({ ...pace({}), tasks: { alone: { start: "2026-12-10", end: "2026-12-12", p90end: "2026-12-14" } } }), alone)).toBe("2026-12-12");
    expect(neededBy(G, null, gate)).toBeNull();
  });
});

describe("the tasks an answer holds up", () => {
  test("a gate in a cycle does not count itself", () => {
    const a = task("a", 0, "Owner");
    const b = task("b", 1);
    const G = graph([a, b], [["a", "b"], ["b", "a"]]);
    expect(heldUp(G, a)).toEqual({ direct: 1, total: 1 });
  });
  test("direct is one step, total is the whole chain, and a task reached twice counts once; the biggest gate is first", () => {
    const g1 = task("g1", 0, "Owner");
    const g2 = task("g2", 1, "Owner");
    const x = task("x", 2);
    const y = task("y", 3);
    const z = task("z", 4);
    const G = graph([g1, g2, x, y, z], [["g1", "x"], ["g1", "y"], ["x", "z"], ["y", "z"], ["g2", "z"]]);
    expect(heldUp(G, g1)).toEqual({ direct: 2, total: 3 });
    expect(gatesOf(G).map((g) => [g.task.id, g.total])).toEqual([["g1", 3], ["g2", 1]]);
  });
});
