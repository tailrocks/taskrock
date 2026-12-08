+++
key = "E-RULES"
title = "Large-plan rules: `check` rules"
type = "Epic"
parent = "INIT"
milestone = "v0.7.0"
+++
## Outcome

- Waves are ordered milestones, and `check` refuses a blocker in a later wave.
- One `taskrock-embed` notation pulls a shared section, or a whole schema file, into a body, and `check` measures the expanded body.
- An issue may list the schema files it `builds`, and `check` verifies that each file exists.
- `check` refuses a Done when that waits on itself, a body that names a file of the draft, an owner spelled in two ways, a truncated or code-only title, a Done when that reads a plan file and a body with nothing to act on, and warns on a gate with no blockers.
- The Initiative template has a `Risks` section.

## Decisions already made

- Every rule is a finding with a file, a key, a rule id and a severity, so the existing output and `--json` carry it. No rule is a new command. Each rule is a variant of `Rule` (added by the `check --json` task).
- This epic is Train C. Its tasks depend on `check --json` and on the one earlier task each really needs (the `_shared` folder, the per-owner configs), so they run in parallel lanes; pull requests that edit the same docs rebase and keep both sides.
- Priority is the order of waves. Blockers are the gates. A blocker that is not real is deleted from the draft, with the reason in the Decisions of the issue; no side file lists relaxed edges.

## Not yet specified

None.

## Out of scope

- A `taskrock waves` command that assigns milestones from seeds.
- The review package and the skill.

## Done when

- [ ] `gh api repos/tailrocks/taskrock/issues/<number of this issue>/sub_issues --paginate --jq '[.[] | select(.state == "open")] | length'` prints `0`
- [ ] `cargo run --locked --quiet -p taskrock -- check crates/taskrock/fixtures/draft-waves --json | jq -e '.ok and ([.plan.milestones[].wave] | all(. != null))'` exits 0
