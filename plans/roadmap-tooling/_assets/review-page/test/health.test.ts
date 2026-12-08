// The plan-health strip's data and the apply result: what the server reads from the plan's files, and what it says when they are absent or wrong.
import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Dataset } from "../server/config";
import { loadDataset } from "../server/data";
import { buildHealth } from "../server/health";
import { PlanPayload, ReviewFile, type CheckFileT, type RawIssueT } from "../src/schema";
import { loadApplied } from "../server/applied";
import { DATA } from "./fixture";

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});
const dir = (): string => {
  const d = mkdtempSync(join(tmpdir(), "taskrock-health-"));
  dirs.push(d);
  return d;
};
const issue = (o: Partial<RawIssueT> & { key: string }): RawIssueT => ({ plan: "p", type: "Task", title: "01 A1.1: Do the thing well", parent: null, blocked_by: [], cross_blocked_by: [], repo: "o/r", milestone: "m", agent: "x", model: null, effort: null, review_agent: null, review_model: null, review_effort: null, sections: [{ heading: "Steps", body: "1. Do it" }], ...o });

describe("what the strip is built from", () => {
  test("the converter's report, from the counts the issue file carries", () => {
    const h = buildHealth([issue({ key: "A" })], { issues: 859, by_type: { Initiative: 19, Epic: 110, Task: 730 }, owner_tasks: 10, blocked_by_links: 1102, cross_plan_links: 479 }, null);
    expect(h.report).toEqual({ issues: 859, initiatives: 19, epics: 110, tasks: 730, owner: 10, blockers: 1102, crossPlan: 479 });
    expect(h.sources).toEqual(["converter report", "quality checks over the issue text"]);
  });
  test("quality checks over the text: each passes with none, and says how many when not", () => {
    const bad = issue({ key: "B", title: "01 A1.2: Write the long title that stops...", sections: [{ heading: "Steps", body: "None. The plan gives no steps." }] });
    const h = buildHealth([issue({ key: "A" }), bad], undefined, null);
    const by = Object.fromEntries(h.checks.map((c) => [c.id, c]));
    expect(by["titles"]).toMatchObject({ status: "warn", detail: "1 title stops in \"...\"" });
    expect(by["steps"]).toMatchObject({ status: "warn" });
    expect(by["where"]).toMatchObject({ status: "pass", detail: "none" });
    expect(h.report).toBeNull();
  });
  test("one finding reads in the singular, several in the plural", () => {
    const reads = (key: string): RawIssueT => issue({ key, sections: [{ heading: "Done when", body: "plans/x/_spec/y.md exists" }] });
    const detail = (n: number): string | undefined => buildHealth(Array.from({ length: n }, (_, k) => reads(`R${k}`)), undefined, null).checks.find((c) => c.id === "done-files")?.detail;
    expect(detail(1)).toBe("1 Done-when line reads a plan file");
    expect(detail(2)).toBe("2 Done-when lines read a plan file");
  });
  test("check results: errors fail, warnings warn, a clean file passes, and the rules that fire most are listed", () => {
    const doc = (o: Partial<CheckFileT> = {}): CheckFileT => ({ schema: 1, ok: true, complete: true, plan: null, findings: [], ...o });
    const clean = buildHealth([], undefined, doc());
    expect(clean.checks).toEqual([{ id: "check", label: "taskrock check", status: "pass", detail: "0 errors, 0 warnings" }]);
    const warned = buildHealth([], undefined, doc({ findings: [{ severity: "warning", rule: "title-length", message: "x" }, { severity: "warning", rule: "title-length", message: "y" }] }));
    expect(warned.checks[0]).toMatchObject({ status: "warn", detail: "0 errors, 2 warnings" });
    expect(warned.checks[1]).toMatchObject({ id: "check:title-length", detail: "2 findings" });
    expect(buildHealth([], undefined, doc({ ok: false })).checks[0]).toMatchObject({ status: "fail" });
    expect(buildHealth([], undefined, doc({ findings: [{ severity: "error", rule: "r", message: "m" }] })).checks[0]).toMatchObject({ status: "fail", detail: "1 errors, 0 warnings" });
    // A check that could not look at the whole plan is not a pass, and neither is a document of another plan or one that is not a check at all.
    expect(buildHealth([], undefined, doc({ complete: false })).checks[0]).toMatchObject({ status: "fail" });
    expect(buildHealth([], undefined, "other").checks[0]).toMatchObject({ status: "fail", detail: expect.stringContaining("another version of the plan") });
    expect(buildHealth([], undefined, "unreadable").checks[0]).toMatchObject({ status: "fail" });
  });
  test("a plan with no report, no issues and no check results has nothing: no sources, no checks", () => {
    expect(buildHealth([], undefined, null)).toEqual({ report: null, checks: [], sources: [] });
  });
  test("reviewers: the issues' review models counted by family, so the page can say who reviews what the plan routes", () => {
    const routed = (key: string, review_model: string | null): RawIssueT => issue({ key, review_model });
    const h = buildHealth([routed("A", "claude-sonnet-5-5"), routed("B", "claude-sonnet-5-5"), routed("C", "claude-opus-5-5"), routed("D", null), routed("E", "gpt-9")], undefined, null);
    expect(h.reviewers).toEqual({ sonnet: 2, opus: 1, other: 1 });
  });
});

describe("read from a plan's files", () => {
  const base = (d: string, o: Partial<Dataset> = {}): Dataset => ({ id: `h-${Math.random()}`, name: "h", review: join(DATA, "review.next.json"), proposal: join(DATA, "proposal.json"), content: join(DATA, "content/demo.json"), schedule: null, reviews: join(d, "none.json"), waves: null, plan: null, check: null, applied: null, ...o });
  const payload = async (ds: Dataset): Promise<ReturnType<typeof PlanPayload.parse>> => PlanPayload.parse(JSON.parse(new TextDecoder().decode((await loadDataset(ds)).plan.body)));

  test("the real plan carries the converter's report, and no apply result", async () => {
    const p = await payload(base(dir()));
    expect(p.health.report).toMatchObject({ issues: 859, initiatives: 19, epics: 110, tasks: 730, owner: 10 });
    expect("applied" in p).toBe(false);
    expect(p.health.reviewers).toEqual({ opus: 720 });
  });
  test("a plan file without counts shows no report, and a check file is read when the plan names one", async () => {
    const d = dir();
    const f = ReviewFile.parse(await Bun.file(join(DATA, "review.next.json")).json());
    await Bun.write(join(d, "review.json"), JSON.stringify({ issues: f.issues }));
    await Bun.write(join(d, "check.json"), JSON.stringify({ schema: 1, ok: false, complete: true, plan: null, findings: [{ severity: "error", rule: "blocker-cycle", message: "A cycle" }] }));
    const p = await payload(base(d, { review: join(d, "review.json"), check: join(d, "check.json") }));
    expect(p.health.report).toBeNull();
    expect(p.health.checks[0]).toMatchObject({ id: "check", status: "fail" });
    expect(p.health.sources).toContain("check results");
  });
  test("a check file that is not a check document is a failing row, not a pass: {}, another schema, not JSON", async () => {
    const d = dir();
    for (const text of ["{not json", "{}", JSON.stringify({ schema: 2, ok: true, complete: true, plan: null, findings: [] })]) {
      await Bun.write(join(d, "check.json"), text);
      await Bun.sleep(5);
      const p = await payload(base(d, { check: join(d, "check.json") }));
      expect([text, p.health.checks[0]?.status]).toEqual([text, "fail"]);
    }
  });
  test("a check made of another version of the plan is a failing row; one for this plan passes", async () => {
    const d = dir();
    const ds = base(d, { check: join(d, "check.json") });
    const digest = (await loadDataset(ds)).digest;
    const doc = (plan: unknown): string => JSON.stringify({ schema: 1, ok: true, complete: true, plan, findings: [] });
    await Bun.write(join(d, "check.json"), doc({ digest: "sha256:" + "0".repeat(64) }));
    expect((await payload(ds)).health.checks[0]).toMatchObject({ status: "fail", detail: expect.stringContaining("another version") });
    await Bun.sleep(5);
    await Bun.write(join(d, "check.json"), doc({ digest }));
    expect((await payload(ds)).health.checks[0]).toMatchObject({ status: "pass" });
  });
});

// The apply result is its own resource, bound to the plan it is about, and read leniently where its writer is.
describe("the apply result", () => {
  const ds = (d: string): Dataset => ({ id: "applied-test", name: "h", review: join(DATA, "review.next.json"), proposal: join(DATA, "proposal.json"), content: join(DATA, "content/demo.json"), reviews: join(d, "rv.json"), schedule: null, waves: null, plan: null, check: null, applied: join(d, "applied.json") });
  const example = async (d: string, over: Record<string, unknown> = {}): Promise<Record<string, unknown>> => ({ ...JSON.parse(await Bun.file(join(DATA, "applied.example.json")).text()), plan: "applied-test", digest: (await loadDataset(ds(d))).digest, ...over });
  const view = async (d: string): Promise<Awaited<ReturnType<typeof loadApplied>>> => loadApplied(join(d, "applied.json"), { plan: "applied-test", digest: (await loadDataset(ds(d))).digest });
  const put = async (d: string, v: unknown): Promise<void> => {
    await Bun.sleep(5);
    await Bun.write(join(d, "applied.json"), typeof v === "string" ? v : JSON.stringify(v));
  };

  test("no file, or no path: nothing to show", async () => {
    const d = dir();
    expect(await view(d)).toEqual({ kind: "none" });
    expect(await loadApplied(null, { plan: "x", digest: "y" })).toEqual({ kind: "none" });
  });
  test("a result for this plan gives progress and the key-to-issue map; its url is ignored, the link is built from repo and number", async () => {
    const d = dir();
    const file = await example(d);
    (file["keyToIssue"] as Record<string, Record<string, unknown>>)["E1"] = { repo: "acme/app", number: 11, url: "javascript:alert(1)", outcome: "created", at: "2026-12-14T09:30:20Z" };
    await put(d, file);
    const v = await view(d);
    if (v.kind !== "result") throw new Error(v.kind);
    expect(v.result).toMatchObject({ total: 4, done: 3, created: 2, existing: 1, failed: 0, state: "budget", resumeAt: null });
    expect(v.result.keyToIssue["E1"]).toEqual({ repo: "acme/app", number: 11, outcome: "created" });
  });
  test("a result for another plan, or another version of this one, shows no progress", async () => {
    const d = dir();
    await put(d, await example(d, { plan: "another-plan" }));
    expect(await view(d)).toEqual({ kind: "other" });
    await put(d, await example(d, { digest: "sha256:" + "1".repeat(64) }));
    expect(await view(d)).toEqual({ kind: "other" });
  });
  test("a rate limit with no resume time (a secondary limit) is a result, and fractional seconds and +00:00 are times", async () => {
    const d = dir();
    await put(d, await example(d, { state: "rate_limit", resumeAt: null, updatedAt: "2026-12-14T09:30:41.250Z", startedAt: "2026-12-14T09:30:05+00:00" }));
    const v = await view(d);
    expect(v.kind).toBe("result");
    expect(v.kind === "result" ? v.result.state : "").toBe("rate_limit");
    expect(v.kind === "result" ? v.result.resumeAt : "x").toBeNull();
  });
  test("a file that is there and cannot be used is 'unreadable', with the counts that did parse; it is never 'nothing created'", async () => {
    const d = dir();
    await put(d, "{not json");
    expect(await view(d)).toEqual({ kind: "unreadable", done: null, total: null });
    await put(d, { done: 120, total: 859, schema: 2 });
    expect(await view(d)).toEqual({ kind: "unreadable", done: 120, total: 859 });
    await put(d, await example(d, { done: 4 }));
    expect((await view(d)).kind).toBe("unreadable");
    await put(d, await example(d, { state: "paused" }));
    expect((await view(d)).kind).toBe("unreadable");
  });
  test("a file that is not a regular file, or is too big, is refused without reading it", async () => {
    const d = dir();
    await Bun.write(join(d, "applied.json"), " ".repeat(3 * 1024 * 1024));
    expect((await view(d)).kind).toBe("unreadable");
    rmSync(join(d, "applied.json"));
    symlinkSync("/dev/zero", join(d, "applied.json"));
    const t0 = Date.now();
    expect((await view(d)).kind).toBe("unreadable");
    expect(Date.now() - t0).toBeLessThan(2000);
  });
  test("writing the result again and again never rebuilds the plan: the plan is the same object, with the same validator", async () => {
    const d = dir();
    const plan = ds(d);
    const first = await loadDataset(plan);
    for (let n = 0; n < 10; n++) await put(d, await example(d, { updatedAt: `2026-12-14T09:30:${String(10 + n).padStart(2, "0")}Z` }));
    const again = await loadDataset(plan);
    expect(again.plan).toBe(first.plan);
    expect(again.plan.etag).toBe(first.plan.etag);
    expect(again.digest).toBe(first.digest);
  });
});
