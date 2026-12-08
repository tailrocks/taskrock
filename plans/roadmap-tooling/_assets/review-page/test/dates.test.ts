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
  test("day 1 is today; earlier days sit on today; daylight saving does not shift a day", () => {
    expect(dayIndex(today, "2026-12-08")).toBe(1);
    expect(dayIndex(today, "2026-12-31")).toBe(24);
    expect(dayIndex(today, "2026-11-01")).toBe(1);
    expect(dayIndex(new Date(2027, 2, 1), "2027-04-01")).toBe(32);
  });
  test("by P90 a milestone fits; by P50 only, it is a stretch; else after", () => {
    expect(kindOf(today, { p50: "2026-12-18", p90: "2026-12-31" })).toBe("fits");
    expect(kindOf(today, { p50: "2026-12-30", p90: "2027-01-08" })).toBe("stretch");
    expect(kindOf(today, { p50: "2027-01-02", p90: "2027-02-01" })).toBe("later");
  });
  test("a part's milestone is its own, else its last release's", () => {
    const s = { assumptions: [], accounts: [], tasks: {}, milestones: [{ wave: "W1", release: "W1a", p50: "2026-12-18", p90: "2026-12-24" }, { wave: "W1", release: "W1b", p50: "2027-01-10", p90: "2027-01-20" }] };
    expect(partMilestone(s, "W1")?.release).toBe("W1b");
    expect(partMilestone({ ...s, milestones: [...s.milestones, { wave: "W1", release: null, p50: "2027-02-01", p90: "2027-02-09" }] }, "W1")?.release).toBeNull();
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
      assumptions: ["Four hours per task.", "Ask someone@example.com"],
      accounts: [{ label: "Team A", email: "a@example.com", lanes: { steady: 4 } }, { label: "Scenario only", routedInBase: false, lanes: 9 }],
      tasks: { "01-atlas/A1-1": { start: "2026-12-08", end: "2026-12-09", p90end: "2026-12-12", lane: 0, account: "a@example.com" } },
      milestones: [{ wave: "W1", p50: "2026-12-20", p90: "2026-12-30" }],
    }));
    const cfg = await Bun.file(join(s.dir, "config.json")).json();
    cfg.datasets[0].schedule = sched;
    await Bun.write(join(s.dir, "config.json"), JSON.stringify(cfg));
    const app = await createApp({ config: await loadConfig(join(s.dir, "config.json")), dev: true, log: () => undefined });
    const text = await (await app.fetch(new Request(new URL("/data/plan.json", ORIGIN)))).text();
    const plan = PlanPayload.parse(JSON.parse(text));
    expect(JSON.stringify(plan.schedule).includes("@")).toBe(false);
    expect(text.includes("example.com")).toBe(false);
    expect(plan.schedule?.tasks["01-atlas/A1-1"]?.account).toBe("Team A");
    expect(plan.schedule?.accounts).toEqual([{ label: "Team A", lanes: 4 }]);
    expect(plan.schedule?.assumptions).toEqual(["Four hours per task."]);
    cfg.datasets[0].schedule = join(s.dir, "nope.json");
    await Bun.write(join(s.dir, "config.json"), JSON.stringify(cfg));
    const app2 = await createApp({ config: await loadConfig(join(s.dir, "config.json")), dev: true, log: () => undefined });
    expect(PlanPayload.parse(await (await app2.fetch(new Request(new URL("/data/plan.json", ORIGIN)))).json()).schedule).toBeNull();
    void ROOT;
  });
});

describe("which milestones a page lists", () => {
  test("the proposal's releases and each part's own milestone; the scheduler's working slices and ALL are not listed", async () => {
    const { listedMilestones, overallMilestone } = await import("../src/dates");
    const m = (wave: string, release: string | null, p50: string) => ({ wave, release, p50, p90: p50 });
    const s = { assumptions: [], accounts: [], tasks: {}, milestones: [m("W0", null, "2026-12-09"), m("W1", null, "2027-01-14"), m("W1", "W1a", "2026-12-24"), m("W1", "W1-bitcoin", "2026-12-24"), m("W2", "W2", "2026-12-28"), m("ALL", null, "2027-01-29")] };
    const listed = listedMilestones(s, [{ id: "W0", releases: [] }, { id: "W1", releases: ["W1a"] }, { id: "W2", releases: [] }]);
    expect(listed.map((x) => `${x.wave}/${x.release}`)).toEqual(["W0/null", "W1/W1a", "W2/W2"]);
    expect(overallMilestone(s)?.wave).toBe("ALL");
  });
});
