// The schedule file at two paces (D2): what the server hands the page, in the order the page shows it, and nothing private.
import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadDataset } from "../server/data";
import type { Dataset } from "../server/config";
import { PlanPayload, type PlanScheduleT } from "../src/schema";
import { DATA } from "./fixture";

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const A = "01-alpha/A1-1";
const pace = (tasks: Record<string, { start: string; end: string; p90end: string }>, doneP50: number, label?: string): Record<string, unknown> => ({
  ...(label ? { label } : {}),
  tasks,
  milestones: [{ wave: "W1", p50: "2026-12-20T10:00+07:00", p90: "2026-12-30T10:00+07:00", tasks: 5, doneBy1231P50: doneP50 }, { wave: "W1", release: "W1a", p50: "2026-12-18T10:00+07:00", p90: "2026-12-26T10:00+07:00", tasks: 2 }],
  doneBy1231: { p10: doneP50 - 10, p50: doneP50 + 0.5, p90: doneP50 + 5, of: 704 },
  finishAll: { p50: "2027-02-02T02:31+07:00", p90: "2027-03-03T09:07+07:00" },
  mLaneDays: 0.5,
  startPredecessors: { applyStartsP50: "2026-12-11T23:58+07:00" },
});
const file = (o: Record<string, unknown> = {}): Record<string, unknown> => ({
  generated: "2026-12-08T02:57:21.868Z",
  notes: ["One note.", "Mail me at me@example.com"],
  accounts: [{ label: "Claude A", email: "a@example.com", lanes: { steady: 2.7 } }],
  assumptions: { bottleneckModel: { repoLanes: { platform: 3 }, defaultRepoLanes: 1 } },
  legacyFieldsPace: "agent",
  tasks: { [A]: { start: "2026-12-12T22:32+07:00", end: "2026-12-13T00:54+07:00", p90end: "2026-12-14T18:46+07:00", account: "a@example.com" } },
  milestones: [{ wave: "W1", release: null, p50: "2026-12-20T10:00+07:00", p90: "2026-12-30T10:00+07:00", tasks: 5 }],
  range: { note: "Neither pace is measured yet." },
  paces: {
    // The file lists the accepted pace first: the page still shows the agent pace first, then it.
    accepted: pace({ [A]: { start: "2026-12-18T06:03+07:00", end: "2026-12-18T12:37+07:00", p90end: "2026-12-26T03:32+07:00" } }, 197, "Accepted pace (0.5 day per M task per lane)"),
    agent: pace({ [A]: { start: "2026-12-12T22:32+07:00", end: "2026-12-13T00:54+07:00", p90end: "2026-12-14T18:46+07:00" } }, 655, "Agent pace"),
  },
  ...o,
});
async function load(o: Record<string, unknown> = {}): Promise<PlanScheduleT> {
  const d = mkdtempSync(join(tmpdir(), "taskrock-sched-"));
  dirs.push(d);
  await Bun.write(join(d, "schedule.json"), JSON.stringify(file(o)));
  const ds: Dataset = { id: `sched-${Math.random()}`, name: "s", review: join(DATA, "review.next.json"), proposal: join(DATA, "proposal.json"), content: join(DATA, "content/demo.json"), schedule: join(d, "schedule.json"), reviews: join(d, "none.json"), waves: null, plan: null, check: null, applied: null };
  const plan = PlanPayload.parse(JSON.parse(new TextDecoder().decode((await loadDataset(ds)).plan.body)));
  if (!plan.schedule) throw new Error("no schedule");
  return plan.schedule;
}

describe("the schedule file, as the page gets it", () => {
  test("both paces are kept, agent pace first whatever the file's order, each with the words the page uses", async () => {
    const s = await load();
    expect(s.paces.map((p) => p.id)).toEqual(["agent", "accepted"]);
    expect(s.paces.map((p) => p.label)).toEqual(["If agents build at full speed", "At the accepted 0.5 day per task"]);
    expect(s.paces.map((p) => p.short)).toEqual(["Full speed", "0.5 day per task"]);
  });
  test("each pace keeps its own dates, its count by 31 December, its finish and its start", async () => {
    const [agent, accepted] = (await load()).paces;
    expect(agent?.tasks[A]?.end.slice(0, 10)).toBe("2026-12-13");
    expect(accepted?.tasks[A]?.end.slice(0, 10)).toBe("2026-12-18");
    expect(agent?.doneByYearEnd).toEqual({ p10: 645, p50: 656, p90: 660, of: 704 });
    expect(accepted?.doneByYearEnd?.p50).toBe(198);
    expect(agent?.finish).toEqual({ p50: "2027-02-02", p90: "2027-03-03" });
    expect(agent?.startsAt).toBe("2026-12-11");
    expect(agent?.milestones.map((m) => [m.wave, m.release])).toEqual([["W1", null], ["W1", "W1a"]]);
  });
  test("a task is sent as its three days only: no time of day, no wait, and no flag unless it is the owner's", async () => {
    expect((await load()).paces[0]?.tasks[A]).toEqual({ start: "2026-12-12", end: "2026-12-13", p90end: "2026-12-14" });
  });
  test("the scheduler's note on both paces comes through; accounts are labels only", async () => {
    const s = await load();
    expect(s.rangeNote).toBe("Neither pace is measured yet.");
    expect(s.accounts).toEqual([{ label: "Claude A", lanes: 2.7 }]);
    expect(JSON.stringify(s).includes("@")).toBe(false);
    expect(s.notes).toEqual(["One note."]);
  });
  test("a file from an older scheduler (no paces) is one pace made of its older fields, under its own words", async () => {
    const s = await load({ paces: undefined, range: undefined, legacyFieldsPace: undefined, baseline: { totalLive: 870, doneBy1231P50: 862 } });
    expect(s.paces).toHaveLength(1);
    expect(s.paces[0]).toMatchObject({ id: "agent", label: "If agents build at full speed" });
    expect(s.paces[0]?.doneByYearEnd).toMatchObject({ p50: 862, of: 870 });
    expect(s.paces[0]?.tasks[A]?.end.slice(0, 10)).toBe("2026-12-13");
    expect(s.rangeNote).toBeNull();
  });
  test("a pace this page has no words for is shown under the file's own label, after the two it knows", async () => {
    const paces = file().paces as Record<string, unknown>;
    const s = await load({ paces: { slow: pace({ [A]: { start: "2026-12-20T00:00+07:00", end: "2026-12-21T00:00+07:00", p90end: "2026-12-22T00:00+07:00" } }, 100, "Slow pace"), ...paces } });
    expect(s.paces.map((p) => [p.id, p.label])).toEqual([["agent", "If agents build at full speed"], ["accepted", "At the accepted 0.5 day per task"], ["slow", "Slow pace"]]);
  });
});

// R5-D5: epics that stand for tasks not yet written are scheduled as estimated tasks; the page must be able to say so beside every count and date they touch.
describe("estimated tasks (R5-D5)", () => {
  const B = "01-alpha/A1-2";
  const est = (o: Record<string, unknown>): Record<string, unknown> => ({ start: "2026-12-20T00:00+07:00", end: "2026-12-21T00:00+07:00", p90end: "2026-12-24T00:00+07:00", wave: "W1", ...o });
  const withEstimate = (): Record<string, unknown> => {
    const paces = file().paces as Record<string, Record<string, unknown>>;
    const mark = (p: Record<string, unknown>, doneP50: number): Record<string, unknown> => ({
      ...p,
      tasks: { ...(p["tasks"] as object), [B]: est({ estimated: true }) },
      doneBy1231: { ...(p["doneBy1231"] as object), of: 712, ofEstimated: 8 },
      byWaveDone: { W1: doneP50 / 1000 },
    });
    return {
      tasks: { [A]: { start: "2026-12-12T22:32+07:00", end: "2026-12-13T00:54+07:00", p90end: "2026-12-14T18:46+07:00", wave: "W1" }, [B]: est({ estimated: true }) },
      estimate: { epics: 2, tasks: 8, note: "Estimated from the epics' own counts; the tasks are written after review." },
      paces: { agent: mark(paces["agent"] ?? {}, 655), accepted: mark(paces["accepted"] ?? {}, 197) },
    };
  };
  test("an estimated task, the count of them behind a total and the file's own note reach the page", async () => {
    const s = await load(withEstimate());
    const agent = s.paces[0];
    expect(agent?.tasks[B]).toEqual({ start: "2026-12-20", end: "2026-12-21", p90end: "2026-12-24", estimated: true });
    expect(agent?.tasks[A]).not.toHaveProperty("estimated");
    expect(agent?.doneByYearEnd).toMatchObject({ of: 712, ofEstimated: 8 });
    expect(agent?.parts["W1"]).toMatchObject({ tasks: 2, estimated: 1 });
    expect(s.estimate).toEqual({ epics: 2, tasks: 8, note: "Estimated from the epics' own counts; the tasks are written after review." });
  });
  test("a file with no estimate reads as before: no flag, 0 estimated, no estimate block", async () => {
    const s = await load();
    expect(s.estimate).toBeUndefined();
    expect(s.paces[0]?.doneByYearEnd).not.toHaveProperty("ofEstimated");
    expect(JSON.stringify(s)).not.toContain("estimated\":true");
  });
  test("an estimate note with an address in it is dropped like any other note", async () => {
    const s = await load({ estimate: { epics: 1, tasks: 2, note: "ask me@example.com" } });
    expect(JSON.stringify(s).includes("@")).toBe(false);
  });
});

describe("the real schedule of 12-08", () => {
  test("two paces of 715 tasks each, with the counts the scheduler wrote", async () => {
    const ds: Dataset = { id: "real-sched", name: "s", review: join(DATA, "review.next.json"), proposal: join(DATA, "proposal.json"), content: join(DATA, "content/demo.json"), schedule: join(DATA, "schedule.json"), reviews: join(DATA, "none.json"), waves: null, plan: null, check: null, applied: null };
    const s = PlanPayload.parse(JSON.parse(new TextDecoder().decode((await loadDataset(ds)).plan.body))).schedule;
    expect(s?.paces.map((p) => [p.id, Object.keys(p.tasks).length, p.doneByYearEnd?.p50, p.doneByYearEnd?.of])).toEqual([["agent", 715, 655, 704], ["accepted", 715, 197, 704]]);
    expect(s?.paces[0]?.startsAt).toBe("2026-12-11");
    expect(s?.paces[1]?.startsAt).toBe("2026-12-14");
  });
});

describe("the fixture scheduler", () => {
  test("scripts/schedule-fixture.ts writes both paces, and the server reads them", async () => {
    const d = mkdtempSync(join(tmpdir(), "taskrock-fixture-"));
    dirs.push(d);
    await Bun.write(join(d, "config.json"), JSON.stringify({ datasets: [{ id: "f", name: "f", review: join(DATA, "review.next.json"), proposal: join(DATA, "proposal.json"), content: join(DATA, "content/demo.json"), reviews: join(d, "rv.json") }] }));
    const run = Bun.spawnSync(["bun", join(import.meta.dir, "../scripts/schedule-fixture.ts"), join(d, "schedule.json")], { env: { ...process.env, CONFIG: join(d, "config.json") } });
    expect(run.exitCode).toBe(0);
    const ds: Dataset = { id: "fx", name: "f", review: join(DATA, "review.next.json"), proposal: join(DATA, "proposal.json"), content: join(DATA, "content/demo.json"), schedule: join(d, "schedule.json"), reviews: join(d, "none.json"), waves: null, plan: null, check: null, applied: null };
    const s = PlanPayload.parse(JSON.parse(new TextDecoder().decode((await loadDataset(ds)).plan.body))).schedule;
    expect(s?.paces.map((p) => p.id)).toEqual(["agent", "accepted"]);
    expect(Object.keys(s?.paces[1]?.tasks ?? {}).length).toBe(Object.keys(s?.paces[0]?.tasks ?? {}).length);
    // The accepted pace is the same plan stretched, so it ends later.
    const last = (i: number): string => Object.values(s?.paces[i]?.tasks ?? {}).map((t) => t.end).sort().at(-1) ?? "";
    expect(last(1) > last(0)).toBe(true);
    expect(JSON.stringify(s).includes("@")).toBe(false);
  }, 30_000);
});
