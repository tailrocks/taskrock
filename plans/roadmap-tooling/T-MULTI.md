+++
key = "T-MULTI"
title = "A draft of 19 plans in subfolders: keys, cross-plan blockers and scale proved by a fixture"
type = "Task"
parent = "E-DRAFT"
blocked_by = ["T-NEST"]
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

A draft that holds the shape of the ChainArgos roadmap (19 plans, one subfolder each, one `plan.toml`, issues of different plans that depend on each other, a milestone for each plan) checks clean, prints as JSON with the right blockers, and checks about a thousand issues within a time limit (a generated draft; the real roadmap is smaller and its numbers come from `check --json`). The rule for a plan that was written as separate drafts is stated and tested: keys are unique in the whole draft, so a key that two plans share is renamed with the plan id in every plan but the lowest-numbered one, and the check names both files when it is not.

## Decisions already made

- One key space. The marker of `apply` is `<!-- taskrock:<plan id>:<key> -->`, a `blocked_by` value is a key, and `check` already refuses a duplicate key. The conversion of 19 drafts that repeat keys (`INIT` nineteen times, `A0-1` in several plans) is therefore a rename of the colliding keys only (R5-D7, R5-D15): the lowest-numbered plan keeps the key and every other plan gets `P<plan number>-<key>` (`P08-A0-1`), a key that no other plan uses is unchanged, and a cross-plan blocker is written as the ordinary key it is. No new syntax, no per-folder key scope.
- New fixture `crates/taskrock/fixtures/draft-multiplan/`: `plan.toml` (id `multiplan`, repo `tailrocks/holla`, the project `https://github.com/orgs/tailrocks/projects/7`, nineteen `[[milestones]]` named `Plan 00` to `Plan 18`) and nineteen subfolders `plan-00` to `plan-18`. Each holds four files: an Initiative, an Epic (parent the Initiative) and two Tasks (parent the Epic; the second `blocked_by` the first). The keys are the converted shape: `plan-00` keeps `INIT`, `A0`, `A0-1` and `A0-2`, and `plan-<NN>` for `NN` from 01 to 18 has `P<NN>-INIT`, `P<NN>-A0`, `P<NN>-A0-1` and `P<NN>-A0-2`. Every issue has `milestone = "Plan <NN>"`. Four cross-plan blockers: `P03-A0-1` blocked by `P01-A0-2`, `P07-A0-1` by `P03-A0-2`, `P12-A0-2` by `P07-A0-2` and `P18-A0-1` by `A0-2` and `P12-A0-2`. Bodies and routing are copied from `fixtures/draft-good`. Write the files with a shell loop or a Bun script that you do not commit.
- New fixture `crates/taskrock/fixtures/draft-multiplan-unprefixed/`: `plan.toml` and two subfolders with an Initiative `INIT` each and a Task `A0-1` each, the unconverted shape (every plan repeats its keys, so the keys collide).
- Tests, binary, in `crates/taskrock/tests/check_multiplan.rs` (and one unit test for the generator below):
  - `a_multi_plan_draft_is_ok`: `check fixtures/draft-multiplan` prints `OK 76 issues` and exits 0.
  - `cross_plan_blockers_are_plain_keys`: `--json` has, for `P18-A0-1`, `blocked_by` equal to `["A0-2","P12-A0-2"]`, and the `file` of `P03-A0-1` starts with `plan-03/`.
  - `each_issue_has_its_plans_milestone`: for every issue the `milestone` is `Plan <NN>` with `NN` the number in its folder name.
  - `unprefixed_repeats_name_both_files`: `check fixtures/draft-multiplan-unprefixed` exits 1 and prints `plan-01/A0-1.md: key A0-1 is also used in plan-00/A0-1.md` and the line for `INIT`; the findings have the rule `duplicate-key`.
  - `a_cross_plan_cycle_is_refused`: a copy in a `Scratch` folder where `A0-2` is blocked by `P18-A0-1`: exit 1 with a `link-cycle` finding.
  - `a_thousand_issues_check_fast`: the test writes a draft of 19 x 53 = 1,007 issues (19 plans, 53 issues each, parents and cross-plan blockers) into a `Scratch` folder and runs `check --json` under a limit of 20 seconds wall clock in a debug build. The test also runs `apply --dry-run` on it with `FakeGh` and requires that the dry run makes no more than 60 GitHub calls (listing, not one call per issue).
- Docs: `docs/structure.md`, section "A draft": a paragraph "A roadmap that was written as several drafts": one `plan.toml`, one subfolder for each plan, a key that two plans share kept by the lowest-numbered plan and prefixed with the plan id in the others, a cross-plan blocker is an ordinary key, a milestone for each plan or wave; the fixtures paragraph names both fixtures. `CHANGELOG.md`, heading `## 0.6.0`: a bullet.

## Steps

1. Write the fixtures and the failing tests.
2. Run them; fix only what they find (the task adds no feature unless a test shows a defect: report such a defect in the pull request with its fix).
3. Edit `docs/structure.md` and `CHANGELOG.md`; run the Done when commands.
4. List in the pull request each mutation and the test it turned red: scope keys by folder; skip the cycle check across folders; make `apply --dry-run` list per issue.

## Done when

- [ ] `cargo run --locked --quiet -p taskrock -- check crates/taskrock/fixtures/draft-multiplan` prints `OK 76 issues` and exits 0
- [ ] `cargo run --locked --quiet -p taskrock -- check crates/taskrock/fixtures/draft-multiplan --json | jq -e '[.issues[] | select(.key == "P18-A0-1")][0].blocked_by == ["A0-2", "P12-A0-2"]'` exits 0
- [ ] `cargo run --locked --quiet -p taskrock -- check crates/taskrock/fixtures/draft-multiplan-unprefixed` exits 1 and prints a line with `is also used in`
- [ ] `cargo nextest run -p taskrock --locked -E 'binary(check_multiplan)'` exits 0 and its summary line has `6 tests run` and no `failed`
- [ ] `mise run check` exits 0

## Out of scope

- The conversion of the ChainArgos plans (the task `Convert the ChainArgos roadmap into one draft`).
- A key scope per folder and any new notation for a cross-plan blocker.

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
