import { expect, test } from "bun:test";
import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { show, validate } from "./apply-result-check";

const load = (name: string): Record<string, unknown> => JSON.parse(readFileSync(resolve(import.meta.dir, name), "utf8"));
const budget = (): Record<string, unknown> => load("applied.example.json");
const limited = (): Record<string, unknown> => load("applied.rate-limit.example.json");

test("every_example_is_valid", () => {
  const files = readdirSync(import.meta.dir).filter((f) => /^applied.*\.example\.json$/.test(f));
  expect(files.length).toBe(4);
  for (const f of files) expect(validate(load(f))).toEqual([]);
});

test("a_rate_limit_without_a_time_is_valid", () => {
  expect(limited().resumeAt).toBeNull();
  expect(validate(limited())).toEqual([]);
  expect(show(limited(), Date.parse("2026-12-14T09:31:00Z"))).toMatchObject({ kind: "rate_limit", tryAfter: "2026-12-14T10:30:20Z" });
  expect(show(load("applied.rate-limit-primary.example.json"), Date.parse("2026-12-14T09:31:00Z"))).toMatchObject({ kind: "rate_limit", tryAfter: "2026-12-14T10:15:00Z" });
});

test("a_resume_time_on_a_budget_stop_is_refused", () => {
  expect(validate({ ...budget(), resumeAt: "2026-12-14T10:15:00Z" })).toEqual(["resumeAt may be set only when state is rate_limit"]);
});

test("the_time_format_is_utc_whole_seconds_with_z", () => {
  for (const bad of ["2026-12-14T09:30:05.123Z", "2026-12-14T09:30:05+00:00", "2026-12-14 09:30:05Z", "2026-12-14T09:30Z"]) expect(validate({ ...budget(), updatedAt: bad }).length).toBeGreaterThan(0);
});

test("the_counts_must_agree", () => {
  expect(validate({ ...budget(), done: 4 })).toContain("done must equal created + existing");
  expect(validate({ ...budget(), failed: 1 })).toContain("failed must equal the length of failures");
  expect(validate({ ...budget(), state: "done" })).toContain("state done needs done == total and failed == 0");
  expect(validate({ ...budget(), finishedAt: null })).toContain("finishedAt is null exactly when state is running");
});

test("a_running_file_older_than_30_seconds_is_interrupted", () => {
  const running = { ...budget(), state: "running", finishedAt: null };
  expect(validate(running)).toEqual([]);
  expect(show(running, Date.parse("2026-12-14T09:31:10Z")).kind).toBe("running");
  expect(show(running, Date.parse("2026-12-14T09:31:12Z")).kind).toBe("interrupted");
  expect(show(running, Date.parse("2026-12-14T09:31:12Z")).silentSeconds).toBe(31);
});
