// The cut simulator: dependents of a cut, what a cut changes read from the scheduler's own run, and the real plan.
import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { cutDelta, cutGraph, dependents, type CutInput, type CutTask } from "../src/cut";
import { scheduleFacts, type PartFacts } from "../src/facts";
import { gatesOf, heldUp } from "../src/gates";
import { isOwner, mapData } from "../src/mapdata";
import { buildModel } from "../src/model";
import { ContentFile, PlanSchedule, ProposalFile, ReviewFile, type PaceT } from "../src/schema";
import { loadDataset } from "../server/data";
import { DATA } from "./fixture";

const task = (id: string, needs: string[] = []): CutTask => ({ id, needs });
/** A pace whose tasks end on the given days; an `agent: false` task is the owner's. */
const paceOf = (ends: Record<string, string>, owner: string[] = []): PaceT => ({
  id: "agent",
  label: "If agents build at full speed",
  short: "Full speed",
  tasks: Object.fromEntries(Object.entries(ends).map(([id, end]) => [id, { start: "2026-12-10", end, p90end: end, ...(owner.includes(id) ? { agent: false as const } : {}) }])),
  parts: {},
  milestones: [],
  doneByYearEnd: null,
  finish: null,
  startsAt: null,
  mLaneDays: null,
});
const facts = (tasks: number, done: number): PartFacts => ({ tasks, done, leftoverTasks: tasks - done, estimated: 0, chip: "", kind: "stretch", finish: null });
const input = (o: Partial<CutInput> & Pick<CutInput, "pace" | "gone">): CutInput => ({ parts: [{ id: "P1", taskIds: ["a", "b"], ownerTaskIds: [] }, { id: "P2", taskIds: ["c", "d", "o"], ownerTaskIds: ["o"] }], cutIds: new Set(), partFacts: new Map(), yearEnd: "2026-12-31", ...o });

describe("what cannot be built once something is cut", () => {
  test("everything that waits for a cut task, however far down, and never the cut task itself or what does not wait for it", () => {
    const g = cutGraph([task("a"), task("b", ["a"]), task("c", ["b"]), task("d"), task("e", ["a", "d"]), task("f", ["d"])]);
    expect([...dependents(g, new Set(["a"]))].sort()).toEqual(["b", "c", "e"]);
    expect([...dependents(g, new Set(["a", "d"]))].sort()).toEqual(["b", "c", "e", "f"]);
    expect([...dependents(g, new Set(["c"]))]).toEqual([]);
  });
  test("a cycle terminates", () => {
    const g = cutGraph([task("a", ["b"]), task("b", ["a"])]);
    expect([...dependents(g, new Set(["a"]))]).toEqual(["b"]);
  });
});

describe("what a cut changes, read from the scheduler's run", () => {
  const pace = paceOf({ a: "2026-12-20", b: "2027-01-05", c: "2026-12-25", d: "2027-02-01", o: "2026-12-12" }, ["o"]);
  test("a cut that removes nothing is no change at all", () => {
    expect(cutDelta(input({ pace, gone: new Set() }))).toEqual({ daysSooner: 0, tasksFewer: 0, doneDelta: 0 });
  });
  test("tasks fewer counts the agents' tasks that go, never the owner's, and the ones done by 31 December are counted by their own end day", () => {
    const d = cutDelta(input({ pace, gone: new Set(["a", "b", "o"]) }));
    expect(d.tasksFewer).toBe(2);
    expect(d.doneDelta).toBe(-1);
  });
  test("a cut never pulls a date earlier: the last task ends when it did, unless the last task itself is cut", () => {
    expect(cutDelta(input({ pace, gone: new Set(["a"]) })).daysSooner).toBe(0);
    expect(cutDelta(input({ pace, gone: new Set(["d"]) })).daysSooner).toBe(27);
  });
  test("a task the schedule leaves out on purpose (cut or conditional) is not counted as built", () => {
    const d = cutDelta(input({ pace, gone: new Set(["c", "d"]), cutIds: new Set(["d"]) }));
    expect(d.tasksFewer).toBe(1);
  });
  test("a part that goes whole counts as the part's own numbers, so the parts add up to the headline", () => {
    const d = cutDelta(input({ pace, gone: new Set(["a", "b"]), partFacts: new Map([["P1", facts(2, 2)]]) }));
    expect(d).toMatchObject({ tasksFewer: 2, doneDelta: -2 });
  });
  test("a part that loses only some tasks counts those, and the done ones in the same share of the part's own count", () => {
    const d = cutDelta(input({ pace: paceOf({ a: "2026-12-01", b: "2026-12-02", c: "2027-01-01", d: "2027-01-02" }), gone: new Set(["a"]), partFacts: new Map([["P1", facts(2, 2)]]) }));
    expect(d).toMatchObject({ tasksFewer: 1, doneDelta: -1 });
  });
});

describe("on the real plan, at both paces", () => {
  async function real() {
    const issues = ReviewFile.parse(await Bun.file(join(DATA, "review.next.json")).json()).issues.map(({ sections: _s, ...r }) => ({ ...r, stage2: false, hash: "" }));
    const content = ContentFile.parse(await Bun.file(join(DATA, "content/demo.json")).json());
    const proposal = ProposalFile.parse(await Bun.file(join(DATA, "proposal.json")).json());
    const D = mapData({ model: buildModel(issues), proposal, content });
    const ds = { id: "cut-real", name: "c", review: join(DATA, "review.next.json"), proposal: join(DATA, "proposal.json"), content: join(DATA, "content/demo.json"), schedule: join(DATA, "schedule.json"), reviews: "x", waves: null, plan: null, check: null, applied: null };
    const sched = PlanSchedule.parse(JSON.parse(new TextDecoder().decode((await loadDataset(ds)).plan.body)).schedule);
    const g = cutGraph(D.steps.tasks.map((t) => ({ id: t.id, needs: D.needs(t).map((b) => b.id) })));
    const parts = D.waves.map((w) => ({ id: w.id, taskIds: w.tasks.map((t) => t.id), ownerTaskIds: w.tasks.filter(isOwner).map((t) => t.id) }));
    const cutIds = new Set(proposal.cuts.map((c) => c.id));
    const f = scheduleFacts({ schedule: sched, parts: D.waves.map((w) => ({ id: w.id, releases: w.releases.map((r) => r.label), taskIds: w.tasks.map((t) => t.id), ownerTaskIds: w.tasks.filter(isOwner).map((t) => t.id) })), cutIds, planTaskIds: new Set(D.steps.tasks.map((t) => t.id)), now: new Date(sched.generated), scenario: "Baseline" });
    return { D, g, sched, parts, cutIds, facts: f };
  }
  /** The closure again, from the issue file's own blockers and nothing of the page's code. */
  const closure = (D: Awaited<ReturnType<typeof real>>["D"], start: Set<string>): Set<string> => {
    const waits = new Map<string, string[]>();
    for (const t of D.steps.tasks) for (const b of D.needs(t)) waits.set(b.id, [...(waits.get(b.id) ?? []), t.id]);
    const seen = new Set(start);
    const stack = [...start];
    for (let id = stack.pop(); id !== undefined; id = stack.pop()) for (const n of waits.get(id) ?? []) if (!seen.has(n)) (seen.add(n), stack.push(n));
    return seen;
  };
  test("what goes with a cut is the closure of the issue file's own blockers, for every part alone and for the first two together", async () => {
    const { D, g } = await real();
    const sets = [...D.waves.map((w) => [w]), D.waves.slice(0, 2)];
    for (const ws of sets) {
      const chosen = new Set(ws.flatMap((w) => w.tasks.map((t) => t.id)));
      expect([ws.map((w) => w.id).join("+"), new Set([...chosen, ...dependents(g, chosen)]).size]).toEqual([ws.map((w) => w.id).join("+"), closure(D, chosen).size]);
    }
    const sizes = (w: number): [number, number] => { const c = new Set(D.waves[w]?.tasks.map((t) => t.id)); return [c.size, dependents(g, c).size]; };
    expect(sizes(0)).toEqual([6, 318]);
    expect(sizes(1)).toEqual([273, 323]);
    expect(sizes(6)).toEqual([137, 0]);
  });
  test("cutting the last part (Later) says what the Overview says of that part, at both paces", async () => {
    const { D, g, sched, parts, cutIds, facts: f } = await real();
    const last = D.waves.at(-1);
    if (!last) throw new Error("no part");
    const chosen = new Set(last.tasks.map((t) => t.id));
    const gone = new Set([...chosen, ...dependents(g, chosen)]);
    sched.paces.forEach((pace, n) => {
      const own = f.paces[n]?.parts.get(last.id);
      const d = cutDelta({ pace, parts, cutIds, partFacts: f.paces[n]?.parts ?? new Map(), gone, yearEnd: "2026-12-31" });
      expect([pace.id, d.tasksFewer, d.doneDelta]).toEqual([pace.id, own?.tasks ?? 0, -(own?.done ?? 0)]);
    });
  });
  test("the cut page and the headline use the same denominators: what the parts hold adds up to the tasks agents build", async () => {
    const { parts, cutIds, facts: f, D, g } = await real();
    const everything = new Set(D.steps.tasks.map((t) => t.id));
    for (const [n, pace] of (await real()).sched.paces.entries()) {
      const d = cutDelta({ pace, parts, cutIds, partFacts: f.paces[n]?.parts ?? new Map(), gone: everything, yearEnd: "2026-12-31" });
      expect([pace.id, d.tasksFewer]).toEqual([pace.id, f.schedulable]);
      void g;
    }
  });
  test("cutting the owner's first part takes a large share of the plan with it: what waits for those answers cannot start", async () => {
    const { D, g } = await real();
    const first = D.waves[0];
    if (!first) throw new Error("no part");
    const chosen = new Set(first.tasks.map((t) => t.id));
    expect(dependents(g, chosen).size + chosen.size).toBeGreaterThan(300);
  });
});

describe("the decision queue", () => {
  test("every owner task, the one that holds up the most first, counted through the whole chain", async () => {
    const issues = ReviewFile.parse(await Bun.file(join(DATA, "review.next.json")).json()).issues.map(({ sections: _s, ...r }) => ({ ...r, stage2: false, hash: "" }));
    const D = mapData({ model: buildModel(issues), proposal: ProposalFile.parse(await Bun.file(join(DATA, "proposal.json")).json()), content: ContentFile.parse(await Bun.file(join(DATA, "content/demo.json")).json()) });
    const gates = gatesOf(D);
    expect(gates).toHaveLength(10);
    expect(gates.map((x) => x.total)).toEqual([...gates.map((x) => x.total)].sort((a, b) => b - a));
    expect(gates[0]?.total).toBeGreaterThan(200);
    for (const x of gates) {
      expect(x.direct).toBeLessThanOrEqual(x.total);
      expect(x.task.agent).toBe("Owner");
      expect(heldUp(D, x.task)).toEqual({ direct: x.direct, total: x.total });
    }
  });
});
