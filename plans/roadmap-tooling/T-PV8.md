+++
key = "T-PV8"
title = "`schedule()`: a deterministic list schedule from sizes, lanes and waits"
type = "Task"
parent = "E-TIME"
blocked_by = ["T-TM1"]
milestone = "v0.7.0"
agent = "tailrocks-frontend-engineer"
runtime = "claude"
model = "claude-sonnet-5-5"
effort = "high"
review_agent = "tailrocks-code-reviewer"
review_runtime = "codex"
review_model = "gpt-6.2-sol"
review_effort = "high"
+++
## Outcome

A pure function computes, for the scenarios `fast`, `plan` and `slow`, when every task, milestone and release finishes, the critical path, the busy share of each repository's lanes and the slack to the target date, and it gives a verdict for each release. It writes no date that was typed in.

## Decisions already made

- Package root: `packages/taskrock-review/` of `tailrocks/taskrock`. Every relative path below is relative to it and every command runs in it. `taskrock` means the binary of this checkout: run `cargo build --locked -p taskrock` once at the repository root and put `<repository root>/target/debug` first on `PATH`. The tests find the binary through `test/helpers/taskrock.ts`, and the environment variable `TASKROCK_BIN` overrides its path.
- Owner decisions of 2026-12-08: a computed schedule is accepted when it comes only from stored `size`, lanes and waits; the calibration is 0.5 day for an `M` task in one lane (12 hours of a lane's clock: agents run around the clock, so an agent day is 24 hours; the owner decision of 2026-12-08 reads "0.5 day" as 12 hours), to be recalibrated after the first wave (tripwire: a measured throughput that differs by more than 30%).
- The `estimate.toml` schema is `src/adapters/estimate.ts` of the task `Sizes and estimate.toml reach the snapshot`; it already has `lanes.fixed`, `scenarios` and the waits keyed by draft key.
- `src/model/schedule.ts`:
  ```ts
  export type Scenario = "fast" | "plan" | "slow";
  export interface SchedTask { readonly key: string; readonly repo: string; readonly size: Size | null; readonly owner: boolean; readonly wave: number | null; readonly blockedBy: readonly string[] }
  export interface ScheduleInput { readonly tasks: readonly SchedTask[]; readonly estimate: Estimate; readonly scenario: Scenario; readonly extraLanes: ReadonlyMap<string, number>; readonly flatSize: Size | null }
  export type Verdict = { kind: "fits"; slackDays: number } | { kind: "edge"; slackDays: number } | { kind: "misses"; lateDays: number } | { kind: "unavailable"; unsized: number }
  export interface Schedule { readonly tasks: ReadonlyMap<string, { start: number; finish: number; lane: number | null }>; readonly criticalByDuration: readonly string[]; readonly criticalByCount: readonly string[]; readonly busy: ReadonlyMap<string, number>; readonly releaseFinish: ReadonlyMap<number, number> }
  export function schedule(input: ScheduleInput): Result<Schedule, ScheduleError>
  export function verdictFor(finishDay: number, targetDay: number, unsized: number): Verdict
  export function dayToDate(start: string, offset: number): string
  ```
  Times are days as numbers from the `start` date (day 0 is the start date at 00:00 UTC).
- Rules of `schedule`:
  - Duration of an agent task: `hours[size] * scenarios[scenario] / agent_hours_per_day` days. A task whose `size` is null uses `flatSize` when it is not null; otherwise `schedule` returns `Err({ kind: "unsized", keys })` and the caller shows no bars.
  - Owner tasks use no lane: they take `owner.default_days` working days, and the days in `owner.no_work` do not count; their finish is the end of the last working day. Agent tasks work every day.
  - A wait (`wait[key]`, a string such as `21d`) is wall-clock time after a task finishes; a successor cannot start before `finish + wait`. A bad duration string is an `Err({ kind: "badWait", key })`.
  - Lanes: `lanes[repo] ?? lanes.default`, plus `extraLanes[repo]` unless the repository is in `lanes.fixed`.
  - The order: a topological order of the tasks; among the ready tasks, the one with the longest remaining tail (the longest sum of durations to a task with no successor) goes first, then the lowest wave, then the key. A task starts at the later of the finish of its blockers (plus waits) and the earliest free time of the lane that frees first in its repository.
  - A cycle returns `Err({ kind: "cycle", path })`.
  - `criticalByDuration` is the chain of tasks, each the blocker or lane predecessor that decided the start of the next, ending at the last task to finish. `criticalByCount` is the longest chain by number of tasks through `blockedBy`.
  - `busy[repo]` is the sum of task durations in that repository divided by `lanes * (last finish - first start)` of that repository.
  - `releaseFinish[wave]` is the largest finish of the tasks with a wave at or below that wave.
- `verdictFor(finishDay, targetDay, unsized)`: `unsized > 0` is `unavailable`. Otherwise `slack = targetDay - finishDay`: `slack > 2` is `fits`, `0 <= slack <= 2` is `edge`, `slack < 0` is `misses` with `lateDays = -slack`. `targetDay` is the target date minus the start date in days.
- Tests, in `test/schedule.test.ts`, with hand-written inputs: a chain of three `M` tasks in one lane finishes at 1.5 days; a fan-out of four `M` tasks takes 2 days in one lane and 1 day in two lanes; `extraLanes` adds a lane and `lanes.fixed` ignores it; a wait of 21 days on a critical task moves its successors; an owner task that ends on a no-work day moves to the next working day; a cycle returns `cycle` with the path; a missing size with `flatSize: null` returns `unsized`; with `flatSize: "M"` it schedules; `verdictFor` at slack 3 is `fits`, at 2 and at 0 is `edge`, at -1 is `misses`, and with one unsized task is `unavailable`; `scenarios` multiply the hours (`slow` is 1.6 times `plan`); the order is the same for the same input (run it twice).
- Two paces, equal weight (owner decision of 2026-12-08, round 1): the scenarios are labelled inputs. `plan` is the accepted pace (0.5 day for an `M` task in one lane) and `fast` is the capacity-model pace read from `estimate.toml`; the function returns both, and no function or view picks one as "the" answer. A line such as `between 600-658 and 862 of 870 by 31 Dec` is built from the two results. Neither pace has been measured on the platform, so the first wave recalibrates both and a day-2 tripwire compares real merges with both lines; a measured rate differing by more than 30 percent from the line it falls under raises the finding `pace-tripwire`.

## Steps

1. Write the tests.
2. Extend the `estimate.toml` schema.
3. Write `schedule.ts`.
4. Run the Done when commands.
5. List in the pull request each mutation and the test it turned red: count owner no-work days; ignore the wait; schedule the shortest tail first.

## Done when

- [ ] `mise exec -- bun run check` exits 0
- [ ] `bun test test/schedule.test.ts` exits 0 and its summary has no `fail`
- [ ] `grep -rn "new Date(\|Date.now" src/model/schedule.ts` exits 1 with no output (the function is pure and reads no clock)
- [ ] `wc -l src/model/schedule.ts | awk '{print ($1 <= 400)}'` prints `1`

## Out of scope

- Drawing the schedule (the next task).
- Reading the sizes from the draft: the caller builds the `SchedTask` list.

## Capabilities

Declared in the plan and approved with this draft's digest. A builder session gets the service-account token of each vault under `credentials` and no other, and writes outside a pull request only through the protected workflow named in `external_writes`; the launcher reads this block from the approved commit, never from the issue text.

```toml
credentials = []
external_writes = []
grants = []
denies = []
owner_login = false
admin_scope = false
risk = []
```
