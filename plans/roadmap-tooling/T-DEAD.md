+++
key = "T-DEAD"
title = "`check` refuses a Done when that waits on its own issue"
type = "Task"
parent = "E-RULES"
blocked_by = ["T-JSON", "T-CFGCHK", "T-SIZE", "T-NEST", "T-EMBED", "T-BUILDS"]
milestone = "v0.6.0"
agent = "tailrocks-systems-engineer"
runtime = "claude"
model = "claude-sonnet-5-5"
effort = "high"
review_agent = "tailrocks-code-reviewer"
review_runtime = "codex"
review_model = "gpt-6.2-sol"
review_effort = "high"
+++
## Outcome

`taskrock check` refuses an issue whose `## Done when` names the key of another issue of the draft that cannot close before this issue closes. Such a box can never pass: the builder would wait for work that waits for the builder.

## Decisions already made

- New file `crates/taskrock/src/draft/check/deadlock.rs` with `pub(super) fn deadlocks(draft: &Draft, out: &mut Vec<Finding>)`, called from `check` in `draft/check.rs` after `waves`.
- The graph: issue `i` "needs" each key of its `blocked_by` that is a key of the draft, and each issue whose `parent` is `i` (a parent closes after its children). Links in `blocked_by` and `parent` are not nodes.
- The names: the text of `format::section(&issue.body, "Done when")`; a key `K` of the draft is named when it appears as a whole token, that is, the characters before and after it are not ASCII letters, digits or `-`. Only a key that holds at least one ASCII digit counts, so a key such as `A` is not found in prose. The issue's own key is skipped. The match is case-sensitive and looks inside code spans too.
- The finding, in the file of `X`, for each named `K` such that `X` is reachable from `K` through "needs" (breadth-first, shortest path): `Done when names <K>, which cannot close before <X> does: <K> -> <...> -> <X>`.
- Tests, binary, in `crates/taskrock/tests/check_deadlock.rs`, with drafts written into a `Scratch` folder (copy `fixtures/draft-good` bodies and routing):
  - `a_box_that_names_a_blocked_task_is_refused`: `T1` has a box that contains `T2`, and `T2` has `blocked_by = ["T1"]`. Exit 1 and the line `T1.md: Done when names T2, which cannot close before T1 does: T2 -> T1`.
  - `a_box_that_names_a_parent_of_a_blocked_task_is_refused`: `T1` names `E2`; `T3` is a child of `E2` and is blocked by `T1`. The line ends `E2 -> T3 -> T1`.
  - `a_box_that_names_a_blocker_passes`: `T2` names `T1` and is blocked by `T1`: `OK`.
  - `a_longer_key_is_not_a_match`: `T1` names `T10`, and `T10` is blocked by `T1`: the line names `T10`; a box that names `T100` where only `T10` is blocked passes. A key with no digit (`A`) in a sentence passes.
- Docs: `docs/structure.md`, section "A draft" or the `draft` row: the rule and `draft::check::deadlock::deadlocks`. `CHANGELOG.md`, heading `## 0.6.0` (add it above `## 0.5.3` when missing): a bullet.
- Findings: every finding of this task is built with a variant of `Rule` (`crates/taskrock/src/draft/check/rule.rs`, added by the task `check --json`) through the helper `at(issue, rule, message)`: `Rule::Deadlock` (`deadlock`). Severity error unless the text says warning. The message texts below do not change.
- Parallel work: other tasks of the initiative run at the same time and edit `draft/check.rs`, `docs/structure.md` and the `CHANGELOG.md` heading. The pull request that merges second rebases and keeps both sides; the layout test must stay green.

## Steps

1. Write the failing tests.
2. Write `deadlock.rs` and call it from `check`.
3. Edit `docs/structure.md` and `CHANGELOG.md`.
4. Run the Done when commands.
5. List in the pull request each mutation and the test it turned red: match a substring; drop the child edges; count the issue's own key.

## Done when

- [ ] `cargo nextest run -p taskrock --locked -E 'binary(check_deadlock)'` exits 0 and its summary line has `4 tests run` and no `failed`
- [ ] `cargo run --locked --quiet -p taskrock -- check crates/taskrock/fixtures/draft-good` prints `OK 4 issues` and exits 0
- [ ] `cargo nextest run -p taskrock --locked -E 'binary(layout)'` exits 0
- [ ] `mise run check` exits 0

## Out of scope

- Keys that are not in the draft, and links.
- Any other rule.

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
