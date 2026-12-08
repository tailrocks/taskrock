+++
key = "E-QUALITY"
title = "Draft quality: what a converted roadmap must pass"
type = "Epic"
parent = "INIT"
milestone = "v0.7.0"
+++
## Outcome

- `check` refuses a truncated or code-only title, a Done when that reads a plan file and a body with nothing to act on, and warns on a gate with no blockers.
- The Initiative template has a `Risks` section.

## Decisions already made

- These are the two rules that the converter of the ChainArgos roadmap and the review app's executive view depend on, so they ship in 0.7.0 and start as soon as `check --json` exists (Train C, first part). The other `check` rules are the epic "Large-plan rules": waves, owner casing and the Done when deadlock ship in 0.6.0 because the converter needs them, embeds, `builds` and paths in 0.8.0.
- Every rule is a finding with a file, a key, a rule id and a severity, so the existing output and `--json` carry it.

## Not yet specified

None.

## Out of scope

- The other `check` rules (the epic "Large-plan rules").

## Done when

- [ ] `gh api repos/tailrocks/taskrock/issues/<number of this issue>/sub_issues --paginate --jq '[.[].state] | length > 0 and all(. == "closed")'` prints `true` (the epic has sub-issues and every one is closed; the old form printed `0` open for an epic with no sub-issue at all, and now prints `false`)
