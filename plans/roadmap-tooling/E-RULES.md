+++
key = "E-RULES"
title = "Large-plan rules: `check` rules and the marks gate"
type = "Epic"
parent = "INIT"
milestone = "v0.7.0"
+++
## Outcome

- Waves are ordered milestones, and `check` refuses a blocker in a later wave.
- One `taskrock-embed` notation pulls a shared section, or a whole schema file, into a body, and `check` measures the expanded body.
- An issue may list the schema files it `builds`, and `check` verifies that each file exists.
- `check` refuses a Done when that waits on itself.
- `check` refuses a body that names a file of the draft.
- `check` refuses an owner spelled in two ways.
- `apply --marks` refuses an issue that is not approved at its current hash.

## Decisions already made

- Every rule is a finding with a file, so the existing output and `--json` carry it. No rule is a new command.
- The tasks run one after another because each adds a rule to `draft/check.rs` and a paragraph to the same docs.
- Priority is the order of waves. Blockers are the gates. A blocker that is not real is deleted from the draft, with the reason in the Decisions of the issue; no side file lists relaxed edges.

## Not yet specified

None.

## Out of scope

- A `taskrock waves` command that assigns milestones from seeds.
- The review package and the skill.

## Done when

- [ ] `gh api repos/tailrocks/taskrock/issues/<number of this issue>/sub_issues --paginate --jq '[.[] | select(.state == "open")] | length'` prints `0`
- [ ] `cargo run --locked --quiet -p taskrock -- check crates/taskrock/fixtures/draft-waves --json | jq -e '.ok and ([.plan.milestones[].wave] | all(. != null))'` exits 0
