+++
key = "T-TM1"
title = "Sizes and `estimate.toml` reach the snapshot"
type = "Task"
parent = "E-TIME"
blocked_by = ["T-RV2", "T-SIZE"]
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

The snapshot carries the size of every issue (from `check --json`) and the parsed `_shared/estimate.toml` (lanes, hours, waits, owner days, scenarios, the start and the target date) from the same run, with a finding for a bad file. Nothing is scheduled yet; the next task does that.

## Decisions already made

- Package root: `packages/taskrock-review/` of `tailrocks/taskrock`. Every relative path below is relative to it and every command runs in it. `taskrock` means the binary of this checkout: run `cargo build --locked -p taskrock` once at the repository root and put `<repository root>/target/debug` first on `PATH`. The tests find the binary through `test/helpers/taskrock.ts`, and the environment variable `TASKROCK_BIN` overrides its path.
- The core prints `size` for each issue (the task `A size for each task`): `XS`, `S`, `M`, `L`, `XL` or null. `src/shared/report-schema.ts` reads it (already optional); `facts` gets `unsized: number` (Tasks and Bugs that are not owner tasks and have no size).
- `src/adapters/estimate.ts`: parse `_shared/estimate.toml` with `Bun.TOML.parse` and zod; `export interface Estimate { start: string; target: string; hours: Record<Size, number>; agentHoursPerDay: number; scenarios: { fast: number; plan: number; slow: number }; lanes: { default: number; byRepo: ReadonlyMap<string, number>; fixed: readonly string[] }; wait: ReadonlyMap<IssueKey, string>; owner: { defaultDays: number; noWork: readonly string[] } }`. Dates are `YYYY-MM-DD`. `[lanes]` holds `default`, an integer for each `owner/repo`, and `fixed` (an array of `owner/repo` that never get an extra lane). `[wait]` is keyed by the key of a draft issue only (a key such as `FG0-6`, or `P08-A0-1` for a key that two plans shared; never a path or `plan/key`) and holds a duration such as `21d`; a key that is not in the draft is a finding `estimate-file` (error) `wait names <key>, which is not an issue`. `[scenarios]` has `fast`, `plan` and `slow` multipliers of the hours; `plan` is 1 and `slow` is 1.6 unless the file says otherwise. A bad file is the finding `estimate-file` (error) with the zod path; a missing file is not a finding (the timeline says `no estimate`).
- Calibration facts the file carries and the page must state (owner decisions of 2026-12-08): `hours.M` is 12 (half a day of one lane for a medium task; agents run around the clock, so `agent_hours_per_day` is 24) in the `plan` scenario, which is the accepted pace; `fast` reads the capacity model of the owner's accounts (a medium task about 2.3 lane-hours); neither pace has been measured on the platform yet, so both are shown with equal weight until the first wave gives a measured rate, and a day-2 tripwire compares real merges with both lines.
- SnapshotSource (`T-RV2`) reads `_shared/estimate.toml` in the same run as `check --json` and puts `estimate: Estimate | null` and its findings in the snapshot of that version; a change of the file starts a run (the watcher already covers `_shared`); `/api/snapshot` carries it, and the `estimate` argument of `payloadHash` (task `One SnapshotSource`) is no longer `null`, so a change of `_shared/estimate.toml` bumps the version, with one test. The estimate never enters a hash: it is not issue text.
- Fixture: `fixtures/draft-roadmap/_shared/estimate.toml` (a start date, a target 2026-12-31, hours `XS 1.5, S 3, M 12, L 24, XL 48`, `agent_hours_per_day 24`, two repos with lanes, a wait of `2d` on one task, owner `default_days 1` with one no-work date) and a `size` on each Task of the fixture.
- Tests: `test/estimate.test.ts` (the fixture parses; a bad duration is a finding with the path; a wait on an unknown key is a finding; defaults for `scenarios`; `lanes.fixed`); `test/snapshot-estimate.test.ts` (the estimate is in the snapshot of the same version; `a_change_of_the_estimate_bumps_the_version` (the payload hash changes, so `version` goes up by one); a bad file leaves the draft usable); `test/facts-size.test.ts`.

## Steps

1. Write the fixture and the tests.
2. Write `estimate.ts` and wire it into `SnapshotSource`.
3. Run the Done when commands.
4. List in the pull request each mutation and the test it turned red: key a wait by path; put the estimate in a hash; fail the snapshot on a bad estimate file.

## Done when

- [ ] `bun run check` exits 0
- [ ] `bun test test/estimate.test.ts test/snapshot-estimate.test.ts test/facts-size.test.ts` exits 0 and its summary has no `fail`
- [ ] `taskrock check fixtures/draft-roadmap --json | jq -e '.ok and .complete and ([.issues[] | select(.type == "Task" and .size == null and .routing.agent != "Owner")] | length) == 0'` exits 0
- [ ] `mise run check` exits 0

## Out of scope

- The schedule function and the timeline page (the next tasks).
- Editing `estimate.toml` in the app.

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
