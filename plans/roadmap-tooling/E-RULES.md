+++
key = "E-RULES"
title = "Large-plan rules: `check` rules"
type = "Epic"
parent = "INIT"
milestone = "v0.8.0"
+++
## Outcome

- Waves are ordered, on a milestone or on an issue, and `check` refuses a blocker in a later wave.
- One `taskrock-embed` notation pulls a shared section, or a whole schema file, into a body, and `check` measures the expanded body.
- An issue may list the schema files it `builds`, and `check` verifies that each file exists.
- `check` refuses a Done when that waits on itself, a body that names a file of the draft and an owner spelled in two ways.

## Decisions already made

- Every rule is a finding with a file, a key, a rule id and a severity, so the existing output and `--json` carry it. No rule is a new command. Each rule is a variant of `Rule` (added by the `check --json` task).
- This epic is Train C. Three of its rules ship in 0.6.0 (waves, the Done when deadlock, owner casing): they police the output of the ChainArgos converter, so they land before it and the converter uses them (`wave` on every milestone of its fixture, and on every task of the ChainArgos draft, R5-D21). The rest (embeds, `builds`, the draft path rule) ships in 0.8.0: the converter needs the quality rules and the `Risks` section (epic "Draft quality"), and a roadmap that the converter writes already follows the rest. Its tasks depend on `check --json` and on the one earlier task each really needs (the `_shared` folder, the per-owner configs), so they run in parallel lanes; pull requests that edit the same docs rebase and keep both sides.
- Priority is the order of waves. Blockers are the gates. A blocker that is not real is deleted from the draft, with the reason in the Decisions of the issue; no side file lists relaxed edges.

## Not yet specified

None.

## Out of scope

- A `taskrock waves` command that assigns milestones from seeds.
- The review package and the skill.

## Done when

- [ ] `gh api repos/tailrocks/taskrock/issues/<number of this issue>/sub_issues --paginate --jq '[.[].state] | length > 0 and all(. == "closed")'` prints `true` (the epic has sub-issues and every one is closed; the old form printed `0` open for an epic with no sub-issue at all, and now prints `false`)
- [ ] `cargo run --locked --quiet -p taskrock -- check crates/taskrock/fixtures/draft-waves --json | jq -e '.ok and ([.plan.milestones[].wave] | all(. != null))'` exits 0
