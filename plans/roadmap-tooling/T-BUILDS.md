+++
key = "T-BUILDS"
title = "A `builds` list names the schema files that a task builds"
type = "Task"
parent = "E-RULES"
blocked_by = ["T-EMBED", "T-OWNERS", "T-RISKS"]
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

A Task or Bug file may carry `builds = ["sql/identity/V003__session.sql", "proto/chainargos/identity/v1/session.proto#SessionService.CreateSession"]`. `taskrock check` verifies that each file exists in the folder `_shared` of the draft and has a known extension, and `check --json` prints the list. The core never reads the `#symbol`.

## Decisions already made

- Owner decision of 2026-12-08 (preview design, question 6): all schema parsing lives in `taskrock-review`. The core only checks that a path exists, so the review package can trust the list.
- Entry form: `<path>` or `<path>#<symbol>`. `<path>` is relative to `_shared`, has no `..` component, is not absolute and has no backslash. The symbol is everything after the first `#` and must not be empty when the `#` is present. Known extensions: `.sql` (also `.ch.sql`), `.proto`, `.graphql`.
- `crates/taskrock/src/draft.rs`: `DraftIssue` gets `pub builds: Vec<String>` (the raw entries); `Draft` gets `pub shared_files: BTreeSet<String>`, the paths relative to `_shared`, with `/`, of every regular file below `_shared` (empty when the folder is missing).
- `crates/taskrock/src/draft/parse.rs`: `RawIssue.builds: Vec<String>` with `#[serde(default)]`; `read` fills `shared_files` through a private `fn shared_files(folder: &Path) -> Result<BTreeSet<String>, Error>`.
- New file `crates/taskrock/src/draft/check/builds.rs` with `pub(super) fn builds(draft: &Draft, out: &mut Vec<Finding>)`, called from `check`. Messages, in the file of the issue:
  - `only a Task or Bug has builds`;
  - `builds: <entry> is not a path inside _shared, optionally followed by #symbol`;
  - `builds: <path> has an unknown extension. Known: .sql, .proto, .graphql`;
  - `builds: _shared/<path> not found`.
- `crates/taskrock/src/draft/json.rs`: each issue gets `builds` (an array of strings) after `size`. Regenerate `crates/taskrock/fixtures/draft-json/expected.json`.
- New fixture `crates/taskrock/fixtures/draft-builds/`: a copy of `draft-good` with `_shared/sql/identity/V001__tenant.sql` (`CREATE TABLE tenant (id uuid PRIMARY KEY);`), and `T01.md` with `builds = ["sql/identity/V001__tenant.sql"]`.
- Tests, binary, in `crates/taskrock/tests/check_builds.rs`: `an_existing_file_passes_and_is_in_the_json`; `a_missing_file_is_a_finding` (a copy in `Scratch` with the file deleted: the line `T01.md: builds: _shared/sql/identity/V001__tenant.sql not found`); `a_path_that_escapes_is_refused` (`../plan.toml`); `an_unknown_extension_is_refused` (`notes.txt`); `builds_on_an_epic_is_refused`; `a_symbol_is_not_read` (`sql/identity/V001__tenant.sql#nothing` passes).
- Docs: `docs/structure.md`, section "A draft": the key `builds`, the folder `_shared`, the fixture. `CHANGELOG.md`, heading `## 0.8.0`: a bullet.
- Findings: every finding of this task is built with a variant of `Rule` (`crates/taskrock/src/draft/check/rule.rs`, added by the task `check --json`) through the helper `at(issue, rule, message)`: `Rule::Builds` (`builds`). Severity error unless the text says warning. The message texts below do not change.
- `builds` is a field of the private struct `IssueIdentity` of `draft/json.rs` (the hashed struct of the task `check --json`), so an edit of it changes the hash of that issue. Add a test in `draft/json/hash_tests.rs` that proves it.
- Parallel work: other tasks of the initiative run at the same time and edit `draft/check.rs`, `docs/structure.md` and the `CHANGELOG.md` heading. The pull request that merges second rebases and keeps both sides; the layout test must stay green.

## Steps

1. Write the failing tests and the fixture.
2. Add the fields and `shared_files`.
3. Write `builds.rs` and call it from `check`.
4. Add `builds` to `json.rs` and regenerate `expected.json`.
5. Edit `docs/structure.md` and `CHANGELOG.md`.
6. Run the Done when commands.
7. List in the pull request each mutation and the test it turned red: skip the existence check; accept `..`; read the symbol.

## Done when

- [ ] `cargo nextest run -p taskrock --locked -E 'binary(check_builds)'` exits 0 and its summary line has `6 tests run` and no `failed`
- [ ] `cargo run --locked --quiet -p taskrock -- check crates/taskrock/fixtures/draft-builds --json | jq -e '[.issues[] | select(.builds | length > 0) | .key] == ["T01"]'` exits 0
- [ ] `cargo run --locked --quiet -p taskrock -- check crates/taskrock/fixtures/draft-good --json | diff - crates/taskrock/fixtures/draft-json/expected.json` exits 0 with no output
- [ ] `cargo nextest run -p taskrock --locked -E 'binary(layout)'` exits 0
- [ ] `mise run check` exits 0

## Out of scope

- Reading, parsing or validating the content of a schema file, and the `#symbol`.
- Sending `builds` to GitHub: it is a draft-only key.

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
