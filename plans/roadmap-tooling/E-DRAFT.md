+++
key = "E-DRAFT"
title = "One draft holds a whole roadmap"
type = "Epic"
parent = "INIT"
milestone = "v0.6.0"
+++
## Outcome

- `docs/design.md` records the two refinements of the owner of 2026-12-08.
- `taskrock check <draft> --json` prints the parsed draft and its findings, with a SHA-256 for each issue.
- A draft is read from subfolders.
- An issue has its own `project`, and each organization has its own config, in `check` and in `apply`.
- An issue may carry a `size` (XS to XL) that `apply` writes to the native `Size` field.

## Decisions already made

- Owner decisions of 2026-12-08: `check --json` is allowed as a flag of an existing command, and a draft may be kept in a repository until it is applied. These are recorded in `docs/design.md` by the first task of this epic.
- Everything is additive. A 0.5 draft (flat folder, one project, one config) stays valid and checks the same.
- The JSON schema is versioned. `schema` is `1`. A later key is added without a new schema number; a removed or renamed key raises it.
- Exit codes of `check` do not change: 0 clean, 1 when there are findings or an error, 2 for a wrong argument (clap), 3 for a refusal.

## Not yet specified

None.

## Out of scope

- The `wave` key, embeds and the new rules (epic "Large-plan rules").
- Any change of the review package.

## Done when

- [ ] `gh api repos/tailrocks/taskrock/issues/<number of this issue>/sub_issues --paginate --jq '[.[] | select(.state == "open")] | length'` prints `0`
- [ ] `cargo run --locked --quiet -p taskrock -- check crates/taskrock/fixtures/draft-nested --json | jq -e '.ok and (.issues | length) == 4'` exits 0
