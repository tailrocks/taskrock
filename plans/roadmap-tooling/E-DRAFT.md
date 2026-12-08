+++
key = "E-DRAFT"
title = "One draft holds a whole roadmap"
type = "Epic"
parent = "INIT"
milestone = "v0.6.0"
+++
## Outcome

- `docs/design.md` records the owner decisions of 2026-12-08 about large drafts, the review package inside this repository and the approval gate.
- `taskrock check <draft> --json` always prints a document for a readable folder: the plan with its hash and digest, the parsed issues with a SHA-256 for each, one findings shape with a rule and a severity, and a parse fault as a finding.
- A draft is read from subfolders, and a draft of 19 plans with cross-plan blockers and 1,019 issues checks clean within a time limit.
- An issue has its own `project`, and each organization has its own config, in `check` and in `apply`.
- An issue may carry a `size` (XS to XL) that `apply` writes to the native `Size` field.

## Decisions already made

- Owner decisions of 2026-12-08: `check --json` is allowed as a flag of an existing command, and a draft may be kept in a repository until it is applied. These are recorded in `docs/design.md` by the first task of this epic.
- Everything is additive. A 0.5 draft (flat folder, one project, one config) stays valid and checks the same.
- The JSON schema is versioned. `schema` is `1`. A later key is added without a new schema number; a removed or renamed key raises it.
- Exit codes of `check`: 0 when no finding is an error, 1 when one is (or the folder cannot be read), 2 for a wrong argument (clap), 3 for a refusal.
- Train A (unblock apply) starts with `check --json`. The tasks of this epic depend only on what they use, so they run in parallel where they can; pull requests that edit the same docs and `CHANGELOG.md` heading rebase and keep both sides.

## Not yet specified

None.

## Out of scope

- The `wave` key, embeds and the new rules (epic "Large-plan rules").
- The review package (its own epic).

## Done when

- [ ] `gh api repos/tailrocks/taskrock/issues/<number of this issue>/sub_issues --paginate --jq '[.[] | select(.state == "open")] | length'` prints `0`
- [ ] `cargo run --locked --quiet -p taskrock -- check crates/taskrock/fixtures/draft-nested --json | jq -e '.ok and (.issues | length) == 4'` exits 0
- [ ] `cargo run --locked --quiet -p taskrock -- check crates/taskrock/fixtures/draft-multiplan` prints `OK 76 issues` and exits 0
