+++
key = "T-WAVE"
title = "Waves as ordered milestones: refuse a blocker in a later wave"
type = "Task"
parent = "E-RULES"
blocked_by = ["T-JSON"]
milestone = "v0.8.0"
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

A `[[milestones]]` table of `plan.toml` may carry `wave = <integer>`. `taskrock check` refuses a blocker that sits in a later wave than the issue it blocks, and `check --json` prints the wave of each milestone and of each issue.

## Decisions already made

- `crates/taskrock/src/draft/parse.rs`: `RawMilestone` gets `wave: Option<u32>`. `crates/taskrock/src/draft.rs`: `Milestone` gets `pub wave: Option<u32>`.
- The wave of an issue is the `wave` of the milestone that the issue names in `milestone`, else of the plan's `milestone`; it is `None` when that milestone has none or the issue has none.
- New file `crates/taskrock/src/draft/check/waves.rs`, with `pub(super) fn waves(draft: &Draft, out: &mut Vec<Finding>)`, called from `check` in `draft/check.rs` after `milestones`. Rules:
  - when at least one milestone has a wave and another has none, one finding in the file `plan.toml`: `milestone <title> has no wave: set wave on every milestone or on none`;
  - for each issue and each `blocked_by` value that is a key of the draft, when both waves are known and the blocker's wave is greater: a finding in the file of the issue, `<key> (wave <n>) is blocked by <blocker> (wave <m>); a blocker must not sit in a later wave`. A parent is not checked. A blocker given as a link is not checked.
- `crates/taskrock/src/draft/json.rs`: each element of `plan.milestones` gets `wave` after `description` (integer or null), and each issue gets `wave` after `milestone` (integer or null). The schema number stays 1: the keys are added. Regenerate `crates/taskrock/fixtures/draft-json/expected.json` with the command of the `check --json` task and commit it.
- New fixture `crates/taskrock/fixtures/draft-waves/`: `plan.toml` with the milestones `W1 First` (`wave = 1`) and `W2 Second` (`wave = 2`), an Initiative and an Epic in `W1 First`, a Task `T1` in `W1 First`, a Task `T2` in `W2 Second` with `blocked_by = ["T1"]`, and a Task `T3` in `W2 Second` that is the child of the Epic. Copy bodies and routing from `draft-good`.
- Tests, binary, in `crates/taskrock/tests/check_waves.rs`, with edited copies of the fixture in a `Scratch` folder: `a_blocker_in_an_earlier_wave_passes` (the fixture: `OK`); `a_blocker_in_a_later_wave_is_refused` (`T1` gets `blocked_by = ["T2"]`: exit 1, the line `T1.md: T1 (wave 1) is blocked by T2 (wave 2); a blocker must not sit in a later wave`); `a_parent_in_a_later_wave_is_not_checked` (the Epic moves to `W2 Second`: `OK`); `a_milestone_without_a_wave_is_refused` (remove `wave = 2`: the `plan.toml` line); `waves_are_in_the_json` (`--json` has `plan.milestones[0].wave == 1` and `issues[]` of `T2` has `wave == 2`).
- Docs: `docs/structure.md`, section "A draft": the `[[milestones]]` table may have `wave`, with the rule and the name of the function `draft::check::waves::waves`; the fixtures paragraph names `draft-waves`. `CHANGELOG.md`: add the heading `## 0.8.0` above `## 0.7.0` when missing and a bullet.
- Findings: every finding of this task is built with a variant of `Rule` (`crates/taskrock/src/draft/check/rule.rs`, added by the task `check --json`) through the helper `at(issue, rule, message)`: `Rule::WaveMissing` (`wave-missing`) and `Rule::WaveOrder` (`wave-order`). Severity error unless the text says warning. The message texts below do not change.
- The wave of an issue is derived from its milestone, so it is not a front matter value; it enters the hash through the plan: `PlanIdentity.milestones` carries each milestone's `wave`, so a change of a wave changes `plan.hash` and every inheriting issue needs the plan approved again. Add a test.
- Parallel work: other tasks of the initiative run at the same time and edit `draft/check.rs`, `docs/structure.md` and the `CHANGELOG.md` heading. The pull request that merges second rebases and keeps both sides; the layout test must stay green.

## Steps

1. Create the fixture folder.
2. Write the failing tests.
3. Add `wave` to the parser and to `Milestone`.
4. Add `waves.rs` and call it from `check`.
5. Add the `wave` keys to `json.rs` and regenerate `expected.json`.
6. Edit `docs/structure.md` and `CHANGELOG.md`.
7. Run the Done when commands.
8. List in the pull request each mutation and the test it turned red: compare with `>=`; check parents; skip the all-or-none rule.

## Done when

- [ ] `cargo nextest run -p taskrock --locked -E 'binary(check_waves)'` exits 0 and its summary line has `5 tests run` and no `failed`
- [ ] `cargo run --locked --quiet -p taskrock -- check crates/taskrock/fixtures/draft-waves` prints `OK` and the number of issues, and exits 0
- [ ] `cargo run --locked --quiet -p taskrock -- check crates/taskrock/fixtures/draft-good --json | diff - crates/taskrock/fixtures/draft-json/expected.json` exits 0 with no output
- [ ] `cargo nextest run -p taskrock --locked -E 'binary(layout)'` exits 0
- [ ] `mise run check` exits 0

## Out of scope

- Assigning milestones to issues automatically.
- A rule about the wave of a parent.
