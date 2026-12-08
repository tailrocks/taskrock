+++
key = "T-WAVE"
title = "Waves as ordered milestones: refuse a blocker in a later wave"
type = "Task"
parent = "E-RULES"
blocked_by = ["T-JSON", "T-CFGCHK", "T-SIZE", "T-NEST", "T-EMBED", "T-BUILDS", "T-DEAD", "T-OWNER"]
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

A `[[milestones]]` table of `plan.toml` may carry `wave = <integer>`, and so may an issue file (R5-D21: one milestone title can then hold issues of several waves, and the issue's own `wave` wins). `taskrock check` refuses a blocker that sits in a later wave than the issue it blocks, and `check --json` prints the wave of each milestone and of each issue.

## Decisions already made

- `Milestone.wave` (`crates/taskrock/src/draft.rs`), its parse (`RawMilestone.wave` in `crates/taskrock/src/draft/parse.rs`), the wave of an issue (`DraftIssue.wave`, its parse and `draft::wave_of`) and the keys `wave` of `check --json` are already made by the task `check --json` and the task that expands `check`, because the approval hash is the wave. This task adds the rule and its fixture.
- The wave of an issue is `draft::wave_of(draft, issue)`: its own `wave` key, else the `wave` of the milestone that the issue names in `milestone`, else of the plan's `milestone`; it is `None` when it has neither. Both rules below use it and nothing else, so a draft whose milestones have no wave and whose tasks carry one is checked.
- New file `crates/taskrock/src/draft/check/waves.rs`, with `pub(super) fn waves(draft: &Draft, out: &mut Vec<Finding>)`, called from `check` in `draft/check.rs` after `milestones`. Rules:
  - when at least one milestone has a wave and another has none, one finding in the file `plan.toml`: `milestone <title> has no wave: set wave on every milestone or on none`;
  - for each issue and each `blocked_by` value that is a key of the draft, when both waves are known and the blocker's wave is greater: a finding in the file of the issue, `<key> (wave <n>) is blocked by <blocker> (wave <m>); a blocker must not sit in a later wave`. A parent is not checked. A blocker given as a link is not checked.
- New fixture `crates/taskrock/fixtures/draft-waves/`: `plan.toml` with the milestones `W1 First` (`wave = 1`) and `W2 Second` (`wave = 2`), an Initiative and an Epic in `W1 First`, a Task `T1` in `W1 First`, a Task `T2` in `W2 Second` with `blocked_by = ["T1"]`, and a Task `T3` in `W2 Second` that is the child of the Epic. Copy bodies and routing from `draft-good`.
- Tests, binary, in `crates/taskrock/tests/check_waves.rs` (eight tests), with edited copies of the fixture in a `Scratch` folder: `a_blocker_in_an_earlier_wave_passes` (the fixture: `OK`); `a_blocker_in_a_later_wave_is_refused` (`T1` gets `blocked_by = ["T2"]`: exit 1, the line `T1.md: T1 (wave 1) is blocked by T2 (wave 2); a blocker must not sit in a later wave`); `a_parent_in_a_later_wave_is_not_checked` (the Epic moves to `W2 Second`: `OK`); `a_milestone_without_a_wave_is_refused` (remove `wave = 2`: the `plan.toml` line); `waves_are_in_the_json` (`--json` has `plan.milestones[0].wave == 1` and `issues[]` of `T2` has `wave == 2`); `an_issue_wave_decides_the_order_rule` (the fixture with `wave = 3` on `T1` while its milestone has wave 1: `T2` (wave 2) is blocked by `T1` (wave 3) and the line `T2.md: T2 (wave 2) is blocked by T1 (wave 3); a blocker must not sit in a later wave` is printed, so the issue's own key, not its milestone, decides); `waves_on_issues_alone_are_checked` (the fixture with no `wave` on either milestone and `wave = 1` on `T1` and `wave = 2` on `T2`: `OK`, no `has no wave` finding, and with `wave = 2` on `T1` and `wave = 1` on `T2` the same refusal as above).
- Docs: `docs/structure.md`, section "A draft": the `[[milestones]]` table and an issue file may have `wave` (the issue's own wins), with the rule and the name of the function `draft::check::waves::waves`; the fixtures paragraph names `draft-waves`. `CHANGELOG.md`, heading `## 0.6.0` (add it above `## 0.5.3` when missing): a bullet.
- Findings: every finding of this task is built with a variant of `Rule` (`crates/taskrock/src/draft/check/rule.rs`, added by the task `check --json`) through the helper `at(issue, rule, message)`: `Rule::WaveMissing` (`wave-missing`) and `Rule::WaveOrder` (`wave-order`). Severity error unless the text says warning. The message texts below do not change.
- The wave of an issue is the `part` of the approval hash. The wave of a milestone is in `PlanIdentity.milestones` (made by the task `check --json`), so a change of it changes `plan.hash` and the hash of every issue whose part moves. The `wave` key of an issue is not in the plan identity, so a change of it changes the hash of that issue and of the issue that follows it, and not `plan.hash`. Add a test in `check_waves.rs`, `a_wave_change_moves_the_part_hashes` (the fixture with `W2 Second` moved to `wave = 1`: the hash of `T3` changes, the hash of `T1` does not, `plan.hash` changes).
- Parallel work: other tasks of the initiative run at the same time and edit `draft/check.rs`, `docs/structure.md` and the `CHANGELOG.md` heading. The pull request that merges second rebases and keeps both sides; the layout test must stay green.

## Steps

1. Create the fixture folder.
2. Write the failing tests.
3. Add `waves.rs` and call it from `check`.
4. Edit `docs/structure.md` and `CHANGELOG.md`.
5. Run the Done when commands.
6. List in the pull request each mutation and the test it turned red: compare with `>=`; check parents; skip the all-or-none rule; read the wave of the milestone and not of the issue.

## Done when

- [ ] `cargo nextest run -p taskrock --locked -E 'binary(check_waves)'` exits 0 and its summary line has `8 tests run` and no `failed`
- [ ] `cargo run --locked --quiet -p taskrock -- check crates/taskrock/fixtures/draft-waves` prints `OK` and the number of issues, and exits 0
- [ ] `cargo run --locked --quiet -p taskrock -- check crates/taskrock/fixtures/draft-good --json | diff - crates/taskrock/fixtures/draft-json/expected.json` exits 0 with no output
- [ ] `cargo nextest run -p taskrock --locked -E 'binary(layout)'` exits 0
- [ ] `mise run check` exits 0

## Out of scope

- Assigning milestones to issues automatically.
- A rule about the wave of a parent.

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
