+++
key = "T-RV15"
title = "The plan health strip from `check`"
type = "Task"
parent = "E-REVIEW"
blocked_by = ["T-RV5"]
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

A one-line strip under the header, on every page, says whether the draft is ready to show: its findings by severity and rule, whether it parsed completely, how many issues have no size or no routing, and how many owner tasks say nothing about what stalls. It links to the findings page and blocks approval while the draft has an error finding.

## Decisions already made

- Package root: `packages/taskrock-review/` of `tailrocks/taskrock`. Every relative path below is relative to it and every command runs in it. `taskrock` means the binary of this checkout: run `cargo build --locked -p taskrock` once at the repository root and put `<repository root>/target/debug` first on `PATH`. The tests find the binary through `test/helpers/taskrock.ts`, and the environment variable `TASKROCK_BIN` overrides its path.
- The strip reads `health(report)` (`T-RV5`) and `facts`. Items: `<n> errors`, `<n> warnings` (each with the top rule as a link to `#/findings?rule=<id>`), `incomplete: <n> files did not parse` (when `complete` is false), `<n> tasks have no size` (when any issue carries a `size` key and some task has none), `<n> issues have no routing` (an issue with no `agent`), `<n> answers do not say what waits on them` (an owner task that unblocks nothing).
- While the report has an error finding or is incomplete, every Approve button is disabled with the sentence `Fix the draft first: <n> errors` and the strip is the warning colour with a word and an icon. The server enforces the same: a bulk or a mark write on a snapshot with an error finding is 409 `the draft has errors; fix it first` (add this to the marks API and its test).
- The findings page supports `?rule=<id>` and `?severity=` filters (parsed with zod) and groups by rule.
- Tests: `test/health-strip.test.ts` (each item appears and disappears with its condition; approval disabled with an error); `test/marks-errors.test.ts` (a write on a snapshot with an error finding is 409 and writes nothing); journey `test/journeys/health.test.ts` (break a copy of the fixture, the strip appears without a reload, Approve is disabled, fix it, the strip goes; axe smoke check).

## Steps

1. Write the tests.
2. Write the strip, the filters and the server refusal.
3. Run the Done when commands.
4. List in the pull request each mutation and the test it turned red: allow approval with an error; show the strip only on the Overview; count warnings as errors.

## Done when

- [ ] `bun run check` exits 0
- [ ] `bun test test/health-strip.test.ts test/marks-errors.test.ts` exits 0 and its summary has no `fail`
- [ ] `bun test test/journeys/health.test.ts` exits 0 with Chrome installed
- [ ] `mise run check` exits 0

## Out of scope

- New core rules: the strip shows what `check` already finds.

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
