+++
key = "T-QUALITY"
title = "`check` refuses truncated titles, plan-file checks and empty bodies, and warns on a gate with no blockers"
type = "Task"
parent = "E-QUALITY"
blocked_by = ["T-JSON"]
milestone = "v0.7.0"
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

Four rules stop a converter or an agent from shipping issues that cannot be built: a title that is cut or is only a code, a Done when box that reads a plan file, a body with nothing a builder can act on, and (as a warning) a task that claims to certify work but waits for nothing. Each is a finding with its own rule id, so a tool can list and filter them.

## Decisions already made

- New file `crates/taskrock/src/draft/check/quality.rs` with `pub(super) fn quality(draft: &Draft, out: &mut Vec<Finding>)`, called from `check` after `titles`. New `Rule` variants (the enum of `draft/check/rule.rs`): `TitleShape` `title-shape`, `DoneWhenPlanFile` `done-when-plan-file`, `EmptyBody` `empty-body` (all error) and `GateNeedsBlockers` `gate-needs-blockers` (warning).
- `title-shape`, one finding for each failing test of a title (messages in the file of the issue): the title ends with `...` or `…`: `the title is cut: it ends with an ellipsis`; the title has fewer than 3 words after a leading code token (a first word that matches `^[A-Z0-9][A-Za-z0-9.-]*:?$` and holds a digit or a dot is a code): `the title has no verb phrase: write what is done`; the title starts with the word `In` followed by a path of the form `owner/name` or a repository name in backticks: `the title names the repository and not the work`.
- `done-when-plan-file`: for each box of `## Done when` (the same box rule as `format::problems`), a command in backticks that holds a path that starts with `plans/` or `redesign/`, or any path that ends in `.md` and contains `/plans/`: `Done when box <n> reads the plan file <path>: a builder cannot read it; check the behavior`.
- `empty-body`: an issue of type Task or Bug whose `## Steps` is empty or only `None.`, and whose `## Decisions already made` is empty or only `None.`: `the body has no decisions and no steps: a builder has nothing to act on`. An Owner task (`agent = "Owner"`) is skipped.
- `gate-needs-blockers` (warning): a Task whose title holds the whole word `complete`, `verified`, `final` or `certified` (case-insensitive) and that has an empty `blocked_by`, in a draft that has at least one other issue: `<key> claims "<word>" but waits for nothing: add blockers on the work it certifies`.
- Warnings do not change the exit code of `check` (it exits 1 only for an error), and `check` prints them as `<file>: warning: <message>`.
- Tests, binary, in `crates/taskrock/tests/check_quality.rs`, drafts in a `Scratch` folder (copy bodies and routing from `fixtures/draft-good`): for each rule a failing and a passing case (a title that ends with three dots; a title `Owner task`; a title `F0.1: Add the table` passes; a title `In ChainArgos/platform`; a Done when box with `grep -c x redesign/plans/07.md`; a box with `grep -c x docs/design.md` passes; a Task with no steps and no decisions; an Owner task with none passes; a task titled `Platform complete and verified` with no blockers gives a warning and exit 0).
- Docs: `docs/structure.md` (`draft` row names `draft::check::quality::quality` and the four ids), `CHANGELOG.md` heading `## 0.7.0`.

## Steps

1. Write the failing tests.
2. Add the four `Rule` variants and `quality.rs`; call it from `check`.
3. Print warnings with the `warning:` prefix and keep the exit code.
4. Edit the docs and `CHANGELOG.md`; run the Done when commands.
5. List in the pull request each mutation and the test it turned red: count an ellipsis in the middle of a title; flag `docs/` paths; skip Owner tasks wrongly; exit 1 on a warning.

## Done when

- [ ] `cargo nextest run -p taskrock --locked -E 'binary(check_quality)'` exits 0 and its summary line has no `failed`
- [ ] `cargo run --locked --quiet -p taskrock -- check crates/taskrock/fixtures/draft-good` prints `OK 4 issues` and exits 0
- [ ] `mise run check` exits 0

## Out of scope

- Judging the quality of prose: no rule here reads meaning, only the shapes above.
- Fixing the ChainArgos titles (the conversion task does).
