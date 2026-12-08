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
- A draft is read from subfolders, and a generated draft of 19 plans with cross-plan blockers and about 1,000 issues checks clean within a time limit. (The ChainArgos roadmap itself is 859 issues in 38 repositories and 1,581 blocker links, 1,102 inside a plan and 479 across plans: those are the numbers `check --json` prints for it, and no text of this plan types them as constants.)
- An issue has its own `project`, and each organization has its own config, in `check` and in `apply`.
- An issue may carry a `size` (XS to XL) that `apply` writes to the native `Size` field.
- `apply::Options` has a `Default`, the arguments of `apply` are one struct, and the work before the first write is one function `preflight` with its gate order written once (task T-OPTS), so each later flag and gate is one line.

## Decisions already made

- Owner decisions of 2026-12-08: `check --json` is allowed as a flag of an existing command, and a draft may be kept in a repository until it is applied. These are recorded in `docs/design.md` by the first task of this epic.
- Everything is additive. A 0.5 draft (flat folder, one project, one config) stays valid and checks the same.
- The JSON schema is versioned. `schema` is `1`. A later key is added without a new schema number; a removed or renamed key raises it.
- Exit codes of `check`: 0 when no finding is an error, 1 when one is (or the folder cannot be read), 2 for a wrong argument (clap), 3 for a refusal.
- Train A (unblock apply) starts with `check --json`. The tasks of this epic depend only on what they use, so they run in parallel where they can; pull requests that edit the same docs and `CHANGELOG.md` heading rebase and keep both sides.

## Not yet specified

None.

## Out of scope

- The rules about waves, embeds and paths (epic "Large-plan rules"; the wave data and the approval part come with `check --json`).
- The review package (its own epic).

## Done when

- [ ] `gh api repos/tailrocks/taskrock/issues/<number of this issue>/sub_issues --paginate --jq '[.[].state] | length > 0 and all(. == "closed")'` prints `true` (the epic has sub-issues and every one is closed; the old form printed `0` open for an epic with no sub-issue at all, and now prints `false`)
- [ ] `cargo run --locked --quiet -p taskrock -- check crates/taskrock/fixtures/draft-nested --json | jq -e '.ok and (.issues | length) == 4'` exits 0
- [ ] `cargo run --locked --quiet -p taskrock -- check crates/taskrock/fixtures/draft-multiplan` prints `OK 76 issues` and exits 0
