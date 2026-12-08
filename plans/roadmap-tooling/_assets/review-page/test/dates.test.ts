// The schedule: calendar positions, what fits by 31 December, and that no account address reaches the page.
import { afterEach, describe, expect, test } from "bun:test";
import { join } from "node:path";
import { dayIndex, kindOf, partMilestone } from "../src/dates";
import { createApp } from "../server/app";
import { loadConfig } from "../server/config";
import { PlanPayload } from "../src/schema";
import { ORIGIN, ROOT, testServer, type TestServer } from "./fixture";

const today = new Date(2026, 11, 8);
describe("days", () => {
  test("day 1 is the first day; an earlier day is below 1, never moved onto it; daylight saving does not shift a day", () => {
    expect(dayIndex(today, "2026-12-08")).toBe(1);
    expect(dayIndex(today, "2026-12-31")).toBe(24);
    expect(dayIndex(today, "2026-11-01")).toBe(-36);
    expect(dayIndex(new Date(2027, 2, 1), "2027-04-01")).toBe(32);
  });
  test("by P90 a milestone fits; by P50 only, it is a stretch; else after", () => {
    expect(kindOf(today, { p50: "2026-12-18", p90: "2026-12-31" })).toBe("fits");
    expect(kindOf(today, { p50: "2026-12-30", p90: "2027-01-08" })).toBe("stretch");
    expect(kindOf(today, { p50: "2027-01-02", p90: "2027-02-01" })).toBe("later");
  });
  test("a part's milestone is its own, else its last release's", () => {
    const m = (release: string | null, p50: string, p90: string) => ({ wave: "W1", release, p50, p90, tasks: null, done: null });
    const s = { generated: "2026-12-08", notes: [], accounts: [], tasks: {}, live: null, doneByYearEnd: null, milestones: [m("W1a", "2026-12-18", "2026-12-24"), m("W1b", "2027-01-10", "2027-01-20")] };
    expect(partMilestone(s, "W1")?.release).toBe("W1b");
    expect(partMilestone({ ...s, milestones: [...s.milestones, m(null, "2027-02-01", "2027-02-09")] }, "W1")?.release).toBeNull();
  });
});

let s: TestServer | null = null;
afterEach(() => {
  s?.close();
  s = null;
});
describe("the schedule file", () => {
  test("the page gets labels, never an e-mail address; a missing file means no dates", async () => {
    s = await testServer();
    const sched = join(s.dir, "schedule.json");
    await Bun.write(sched, JSON.stringify({
      generated: "2026-12-08T01:36:15.021Z",
      notes: ["Four hours per task.", "Ask someone@example.com"],
      accounts: [{ label: "Team A", email: "a@example.com", lanes: { steady: 4 } }, { label: "Scenario only", routed: false, lanes: 9 }],
      tasks: { "01-alpha/A1-1": { start: "2026-12-08", end: "2026-12-09", p90end: "2026-12-12", lane: 0, account: "a@example.com" } },
      milestones: [{ wave: "W1", p50: "2026-12-20", p90: "2026-12-30" }],
    }));
    const cfg = await Bun.file(join(s.dir, "config.json")).json();
    cfg.datasets[0].schedule = sched;
    // The fixture's own app holds rv.json; the apps below take their own store.
    cfg.datasets[0].reviews = join(s.dir, "rv-schedule.json");
    await Bun.write(join(s.dir, "config.json"), JSON.stringify(cfg));
    const app = await createApp({ config: await loadConfig(join(s.dir, "config.json")), dev: true, log: () => undefined });
    const text = await (await app.fetch(new Request(new URL("/data/plan.json", ORIGIN)))).text();
    const plan = PlanPayload.parse(JSON.parse(text));
    expect(JSON.stringify(plan.schedule).includes("@")).toBe(false);
    expect(text.includes("example.com")).toBe(false);
    expect(plan.schedule?.accounts).toEqual([{ label: "Team A", lanes: 4 }]);
    expect(plan.schedule?.generated).toBe("2026-12-08");
    expect(plan.schedule?.notes).toEqual(["Four hours per task."]);
    await app.close();
    cfg.datasets[0].schedule = join(s.dir, "nope.json");
    await Bun.write(join(s.dir, "config.json"), JSON.stringify(cfg));
    const app2 = await createApp({ config: await loadConfig(join(s.dir, "config.json")), dev: true, log: () => undefined });
    expect(PlanPayload.parse(await (await app2.fetch(new Request(new URL("/data/plan.json", ORIGIN)))).json()).schedule).toBeNull();
    await app2.close();
    void ROOT;
  });
});

describe("the plan-wide milestone", () => {
  test("the scheduler's ALL slice is the whole plan's estimate", async () => {
    const { overallMilestone } = await import("../src/dates");
    const m = (wave: string, release: string | null, p50: string) => ({ wave, release, p50, p90: p50, tasks: null, done: null });
    const s = { generated: "2026-12-08", notes: [], live: null, doneByYearEnd: null, accounts: [], tasks: {}, milestones: [m("W0", null, "2026-12-09"), m("W1", null, "2027-01-14"), m("W1", "W1a", "2026-12-24"), m("W1", "W1-bitcoin", "2026-12-24"), m("W2", "W2", "2026-12-28"), m("ALL", null, "2027-01-29")] };
    expect(overallMilestone(s)?.wave).toBe("ALL");
  });
});
