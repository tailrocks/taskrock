import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { ageText, MAX_AGE_DAYS, scheduleFacts, type FactsInput } from "../src/facts";
import { PACE_WORDS, PlanSchedule, type PaceMilestoneT, type PaceT, type PlanScheduleT } from "../src/schema";
import { loadDataset } from "../server/data";
import { DATA } from "./fixture";

const m = (wave: string, release: string | null, p50: string, p90: string, tasks: number | null = null, done: number | null = null): PaceMilestoneT => ({ wave, release, p50, p90, tasks, done });
const t = (start: string, end: string, agent = true): PaceT["tasks"][string] => ({ start, end, p90end: end, ...(agent ? {} : { agent: false as const }) });
/** A pace: `shift` days later than the first one, so the two disagree about everything. */
const pace = (id: "agent" | "accepted", shift: number, o: Partial<PaceT> = {}): PaceT => {
  const d = (s: string): string => new Date(Date.UTC(Number(s.slice(0, 4)), Number(s.slice(5, 7)) - 1, Number(s.slice(8, 10)) + shift)).toISOString().slice(0, 10);
  return {
    id,
    ...PACE_WORDS[id],
    tasks: { "p/a": t(d("2026-12-09"), d("2026-12-10")), "p/b": t(d("2026-12-10"), d("2026-12-20")), "p/c": t(d("2026-12-12"), d("2027-01-05")), "p/cut": t(d("2026-12-09"), d("2026-12-09")), "p/o": t(d("2026-12-09"), d("2026-12-09"), false) },
    parts: {},
    milestones: [m("W0", null, d("2026-12-10"), d("2026-12-10")), m("W0", "W0-answers", d("2026-12-19"), d("2026-12-28")), m("W1", "W1a", d("2026-12-15"), d("2026-12-24")), m("W1", "W1b", d("2026-12-20"), d("2026-12-30")), m("W1", "W1c", d("2027-01-06"), d("2027-01-21")), m("W2", null, d("2027-01-02"), d("2027-01-30")), m("ALL", null, d("2027-01-11"), d("2027-01-28"), 704, 700)],
    doneByYearEnd: { p10: 400, p50: shift === 0 ? 655 : 197, p90: 668, of: 704 },
    finish: { p50: d("2027-01-11"), p90: d("2027-01-28") },
    startsAt: d("2026-12-11"),
    mLaneDays: null,
    ...o,
  };
};
const sched = (o: Partial<PlanScheduleT> = {}): PlanScheduleT => ({
  generated: "2026-12-08",
  notes: [],
  rangeNote: null,
  accounts: [],
  paces: [pace("agent", 0), pace("accepted", 30)],
  ...o,
});
const input = (o: Partial<FactsInput> = {}): FactsInput => ({
  schedule: sched(),
  parts: [
    { id: "W0", releases: [], taskIds: ["p/o"], ownerTaskIds: ["p/o"] },
    { id: "W1", releases: ["W1a", "W1b", "W1c"], taskIds: ["p/a", "p/b", "p/c", "p/cut"], ownerTaskIds: [] },
    { id: "W2", releases: [], taskIds: [], ownerTaskIds: [] },
  ],
  cutIds: new Set(["p/cut"]),
  planTaskIds: new Set(["p/a", "p/b", "p/c", "p/cut", "p/o"]),
  now: new Date(2026, 11, 8),
  scenario: "Baseline",
  ...o,
});

describe("two paces, none of them the answer (D2)", () => {
  test("every number comes once per pace, in the order the file gives, each with its full label", () => {
    const f = scheduleFacts(input());
    expect(f.paces.map((p) => p.id)).toEqual(["agent", "accepted"]);
    expect(f.paces.map((p) => p.label)).toEqual(["If agents build at full speed", "At the accepted 0.5 day per task"]);
    expect(f.paces.map((p) => p.doneByYearEnd)).toEqual([655, 197]);
    expect(f.paces[0]?.yearText).toBe("655 of 704 tasks done by 31 December");
    expect(f.paces[1]?.yearText).toBe("197 of 704 tasks done by 31 December");
  });
  test("the range is the lowest and the highest, said once, and the basis counts the agents' tasks and the owner's", () => {
    const f = scheduleFacts(input());
    expect(f.range).toEqual({ low: 197, high: 655 });
    expect(f.rangeText).toBe("Between 197 and 655 of 704 tasks done by 31 December, depending on the pace.");
    expect(f.schedulable).toBe(704);
    expect(f.basis).toBe("704 tasks for agents, 1 for you");
    expect(f.unscheduled).toBe(0);
  });
  test("each pace finishes on its own date", () => {
    const f = scheduleFacts(input());
    expect(f.paces[0]?.finishText).toBe("Everything finishes about Jan 11, 2027, 9 in 10 by Jan 28, 2027.");
    expect(f.paces[1]?.finishText).toBe("Everything finishes about Feb 10, 2027, 9 in 10 by Feb 27, 2027.");
  });
  test("a part says its tasks done by 31 December in tasks, at each pace; never a word like \"None\"", () => {
    const f = scheduleFacts(input());
    expect(f.paces[0]?.parts.get("W1")).toMatchObject({ chip: "2 of 3 tasks by 31 Dec", kind: "stretch", tasks: 3, done: 2, leftoverTasks: 1 });
    expect(f.paces[1]?.parts.get("W1")).toMatchObject({ chip: "0 of 3 tasks by 31 Dec", kind: "later", done: 0 });
    // A part that holds only the owner's tasks has no agent tasks to count.
    expect(f.paces[0]?.parts.get("W0")).toBeUndefined();
    expect(f.paces[0]?.parts.get("W3")).toBeUndefined();
    for (const p of f.paces) for (const x of p.parts.values()) expect(x.chip).not.toMatch(/None|All by/);
  });
  test("the parts add up to the headline: shares of each part's tasks, scaled to the count and rounded by largest remainder", () => {
    const shares = { W1: { tasks: 273, share: 0.993 }, W2: { tasks: 99, share: 1 }, W3: { tasks: 65, share: 0.97 }, W4: { tasks: 73, share: 0.986 }, W5: { tasks: 73, share: 0.526 }, W6: { tasks: 117, share: 0.934 }, W0: { tasks: 4, share: 1 } };
    const parts = Object.keys(shares).map((id) => ({ id, releases: [], taskIds: [], ownerTaskIds: [] }));
    const sch = sched({ paces: [pace("agent", 0, { parts: shares }), pace("accepted", 30, { parts: { W1: { tasks: 273, share: 0.388 }, W2: { tasks: 99, share: 0.202 }, W3: { tasks: 65, share: 0.333 }, W4: { tasks: 73, share: 0.26 }, W5: { tasks: 73, share: 0.079 }, W6: { tasks: 117, share: 0.165 }, W0: { tasks: 4, share: 1 } } })] });
    const f = scheduleFacts(input({ schedule: sch, parts, planTaskIds: new Set(["a"]) }));
    for (const p of f.paces) {
      const sum = [...p.parts.values()].reduce((n, x) => n + x.done, 0);
      expect([p.id, sum]).toEqual([p.id, p.doneByYearEnd ?? -1]);
      for (const x of p.parts.values()) expect(x.done).toBeLessThanOrEqual(x.tasks);
    }
    expect(f.paces[0]?.parts.get("W1")?.done).toBeGreaterThan(268);
  });
  test("one denominator: the plan's tasks, the agents', the owner's and the ones the schedule leaves out say the same total", () => {
    const f = scheduleFacts(input({ planTaskIds: new Set(Array.from({ length: 715 }, (_, n) => `t${n}`)), cutIds: new Set() }));
    expect(f.planTasks).toBe(715);
    expect(f.schedulable + f.owner + f.unscheduled).toBe(715);
    expect(f.basis).toBe(`704 tasks for agents, ${f.owner} for you, ${f.unscheduled} not scheduled (cut, merged or conditional)`);
  });
  test("the owner acts by a date at each pace, and the last outside answer arrives later", () => {
    const f = scheduleFacts(input());
    expect(f.paces[0]?.ownerActBy).toBe("2026-12-10");
    expect(f.paces[1]?.ownerActBy).toBe("2027-01-09");
    expect(f.paces[0]?.answerArrivesBy).toEqual({ p50: "2026-12-19", p90: "2026-12-28" });
  });
  test("a file with one pace still works: one entry, and its own range", () => {
    const f = scheduleFacts(input({ schedule: sched({ paces: [pace("agent", 0)] }) }));
    expect(f.paces).toHaveLength(1);
    expect(f.rangeText).toBe("655 of 704 tasks done by 31 December.");
  });
  test("a pace with no count gives no range, and the count falls back to the tasks that are left", () => {
    const f = scheduleFacts(input({ schedule: sched({ paces: [pace("agent", 0, { doneByYearEnd: null })] }) }));
    expect(f.range).toBeNull();
    expect(f.rangeText).toBe("");
    // five tasks, one cut: four remain, one of them is the owner's.
    expect(f.schedulable).toBe(4 - 1);
  });
  test("cut tasks never count as the owner's", () => {
    expect(scheduleFacts(input({ cutIds: new Set(["p/cut", "p/o"]) })).owner).toBe(0);
  });
  test("the scenario label passes through", () => {
    expect(scheduleFacts(input({ scenario: "Fewer builders" })).scenario).toBe("Fewer builders");
  });
});

describe("the age of an estimate", () => {
  test("it is made on the schedule's day; the viewer's clock only decides whether it is old", () => {
    expect(scheduleFacts(input()).madeOn).toBe("Dec 8");
    const fresh = scheduleFacts(input({ now: new Date(2026, 11, 8 + MAX_AGE_DAYS) }));
    expect(fresh.outOfDate).toBe(false);
    const old = scheduleFacts(input({ now: new Date(2026, 11, 20) }));
    expect(old).toMatchObject({ ageDays: 12, outOfDate: true });
    expect(ageText(old)).toBe("Estimate made Dec 8. This estimate is out of date: regenerate it.");
    expect(ageText(fresh)).toBe("Estimate made Dec 8.");
  });
  test("the calendar starts at the estimate, whatever day the page is opened, and never after the first task", () => {
    expect(scheduleFacts(input({ now: new Date(2027, 0, 20) })).start).toEqual(new Date(2026, 11, 8));
    const early = scheduleFacts(input({ schedule: sched({ paces: [pace("agent", 0, { tasks: { "p/x": t("2026-12-01", "2026-12-02") } })] }) }));
    expect(early.start).toEqual(new Date(2026, 11, 1));
  });
});

describe("on the real schedule", () => {
  test("both paces, with the counts and dates the scheduler wrote on 12-08", async () => {
    // The server reads the schedule; here the pinned copy goes through the same reader.
    const ds = { id: "facts", name: "facts", review: join(DATA, "review.next.json"), proposal: join(DATA, "proposal.json"), content: join(DATA, "content/demo.json"), schedule: join(DATA, "schedule.json"), reviews: join(DATA, "none.json"), waves: null, plan: null, check: null, applied: null };
    const sch = PlanSchedule.parse(JSON.parse(new TextDecoder().decode((await loadDataset(ds)).plan.body)).schedule);
    const proposal = JSON.parse(await Bun.file(join(DATA, "proposal.json")).text());
    const parts = (proposal.steps as { phase: string; releases: { label: string; taskIds: string[] }[]; epics: { taskIds?: string[] }[]; ownerTasks: { id: string }[] }[]).map((s) => ({ id: s.phase, releases: s.releases.map((r) => r.label), taskIds: [...new Set([...s.releases.flatMap((r) => r.taskIds), ...s.ownerTasks.map((o) => o.id)])], ownerTaskIds: s.ownerTasks.map((o) => o.id) }));
    const f = scheduleFacts({ schedule: sch, parts, cutIds: new Set((proposal.cuts as { id: string }[]).map((c) => c.id)), planTaskIds: new Set(parts.flatMap((p) => p.taskIds)), now: new Date(2026, 11, 8), scenario: "Baseline" });
    // 197 is the pinned test copy of the schedule (median 196.5); the live schedule gives 194.5 and the page shows 195.
    expect(f.paces.map((p) => [p.id, p.doneByYearEnd])).toEqual([["agent", 655], ["accepted", 197]]);
    expect(f.rangeText).toBe("Between 197 and 655 of 704 tasks done by 31 December, depending on the pace.");
    expect(f.schedulable).toBe(704);
    expect(f.paces[0]?.finish?.p50).toBe("2027-02-02");
    expect(f.paces[1]?.finish?.p50).toBe("2027-03-28");
    expect(f.paces[1]?.finish?.p90).toBe("2027-08-01");
    // Alpha at full speed: nearly all of its 273 tasks are done by 31 December. The card never says "None" for a part that is nearly done.
    expect(f.paces[0]?.parts.get("W1")?.chip).toMatch(/^2[67]\d of 273 tasks by 31 Dec$/);
    const sum = (i: number): number => [...(f.paces[i]?.parts.values() ?? [])].reduce((n, x) => n + x.done, 0);
    expect([sum(0), sum(1)]).toEqual([655, f.paces[1]?.doneByYearEnd ?? -1]);
    expect(f.paces[0]?.ownerActBy).not.toBeNull();
    expect((f.paces[1]?.ownerActBy ?? "") > (f.paces[0]?.ownerActBy ?? "")).toBe(true);
  });
});
