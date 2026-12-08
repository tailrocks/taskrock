+++
key = "T-SIZE"
title = "A `size` for each task, sent to the native `Size` field"
type = "Task"
parent = "E-DRAFT"
blocked_by = ["T-PROJ", "T-OWNERS"]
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

A Task or Bug file may carry `size = "XS" | "S" | "M" | "L" | "XL"`. `taskrock check` refuses any other value or a size on another kind of issue, `check --json` prints it, and `taskrock apply` writes it to the native issue field `Size` of the organization.

## Decisions already made

- GitHub's default issue field `Effort` holds work sizes, and `taskrock setup` renames it to `Size` (`crates/taskrock/src/setup/fields.rs`). The draft key `effort` stays the builder's reasoning effort and is not a size. Owner decision of 2026-12-08: the size goes to the native field, so the timeline of the review package and `taskrock-goal` can both use it.
- `crates/taskrock/src/fields.rs`: `#[derive(Debug, Clone, Copy, PartialEq, Eq)] pub enum Size { Xs, S, M, L, Xl }` with `pub fn as_str(self) -> &'static str` (`"XS"`, `"S"`, `"M"`, `"L"`, `"XL"`) and `impl FromStr` with `type Err = ()` that accepts the exact upper-case names only.
- `crates/taskrock/src/draft/parse.rs`: `RawIssue.size: Option<String>`; `parse_issue` converts it. A bad value is `Error::Draft { file, message: "size must be one of XS, S, M, L, XL" }`. `DraftIssue` gets `pub size: Option<Size>`.
- `crates/taskrock/src/draft/check/body.rs`: new `pub(super) fn sizes(draft, out)`, called from `check`: a size on an issue that is not a Task or a Bug gets `only a Task or Bug has a size`; a size on an Owner task gets `an Owner task has no size`.
- `crates/taskrock/src/apply/create.rs`, function `field_values`: after the routing fields, when `issue.size` is `Some`, push `{"field_id": <id of the field Size>, "value": "<M>"}`. The ids are those of the owner of `issue.repo` (the per-owner map of the task `apply`: put each issue in its own project (T-PROJ): `field_ids` is a `BTreeMap<RepoOwnerKey, BTreeMap<String, u64>>` and `create_one` picks the map of the issue's owner). When that owner's `fields` has no `Size`, return `Error::Project("the organization <owner> has no issue field Size. Run taskrock setup")`.
- `crates/taskrock/src/draft/json.rs`: each issue gets `size` (a string or null) after `routing`. Regenerate `crates/taskrock/fixtures/draft-json/expected.json` with the command of the `check --json` task and commit it; no `hash` line of it changes (the Done when proves it), and after a rebase onto a task that also regenerated it, run the command again instead of merging the file by hand.
- New fixture `crates/taskrock/fixtures/draft-size/`: a copy of `draft-good` whose `T01.md` has `size = "M"`.
- Tests:
  - binary tests in `crates/taskrock/tests/check_size.rs`: `a_valid_size_passes_and_is_in_the_json` (`check fixtures/draft-size --json`: the issue `T01` has `size` `"M"`, the others `null`); `an_invalid_size_names_the_file` (a copy in `Scratch` with `size = "XXL"`: exit 1 and standard error `error: T01.md: size must be one of XS, S, M, L, XL`); `a_size_on_an_epic_is_refused` (the line `E1.md: only a Task or Bug has a size`); `a_size_on_an_owner_task_is_refused`; `an_absent_size_is_allowed` (`draft-good` stays `OK 4 issues`).
  - an apply test in `crates/taskrock/src/apply/create/tests.rs` or a sibling file listed in `docs/structure.md`, `size_is_sent_to_the_size_field`: the `POST` body of `T01` holds `{"field_id": <Size id>, "value": "M"}`; and `a_missing_size_field_stops_apply_for_that_owner`: on the fixture `draft-orgs`, with a `size` on `T2` (ChainArgos) and an `issue-fields` answer of `orgs/ChainArgos` that has no `Size` while the one of `orgs/tailrocks` has it, `apply` returns `Error::Project` naming `ChainArgos` before any `POST`.
- Docs: `docs/structure.md`: add `size` to the list of issue keys, and name `Size`. `docs/setup.md`, the `apply` row: the size goes to the field `Size`. `CHANGELOG.md`, heading `## 0.6.0`: a bullet.
- `size` is an optional key of the approval record (the closed set of `docs/approval-hash.md` section 1): the field `size: Option<String>` of the private struct `IssueIdentity` of `draft/json.rs` has `#[serde(skip_serializing_if = "Option::is_none")]`, so an edit of it changes the hash of that issue and an issue without a size keeps the hash it had. This task adds no cases to the vectors file: it already holds `size-present`. Delete `"size"` from `PENDING` in `crates/taskrock/tests/approval_vectors.rs` so that case runs. Add to `draft/json/hash_tests.rs`: `a_size_edit_changes_only_that_issues_hash` and `a_key_absent_from_a_draft_does_not_change_hashes` (reads the case `base` of `fixtures/approval-hash/vectors.json`, which was published before this task, builds it with the code that knows `size` and compares all six hashes).
- Findings: every finding of this task is built with a variant of `Rule` (`crates/taskrock/src/draft/check/rule.rs`, added by the task `check --json`) through the helper `at(issue, rule, message)`: `Rule::Size` (`size`) for a bad size or a size on an issue that is not a Task or Bug, if the task defines such a finding; a bad value in front matter is otherwise a parse fault. Severity error unless the text says warning. The message texts below do not change.

## Steps

1. Write the failing tests and the fixture.
2. Add `Size`, parse it, and add the `size` field to `DraftIssue`.
3. Add the rule `sizes`.
4. Change `field_values` in `create.rs`.
5. Add `size` to `json.rs` and regenerate `expected.json`.
6. Edit the docs and `CHANGELOG.md`.
7. Run the Done when commands.
8. List in the pull request each mutation and the test it turned red: accept `XXL`; skip the Owner rule; send no `Size`; send the plan owner's field ids to another owner; write `size: null` into the record.

## Done when

- [ ] `cargo nextest run -p taskrock --locked -E 'binary(check_size) | test(size_is_sent_to_the_size_field) | test(a_missing_size_field_stops_apply_for_that_owner) | test(a_size_edit_changes_only_that_issues_hash) | test(a_key_absent_from_a_draft_does_not_change_hashes)'` exits 0 and its summary line has `9 tests run` and no `failed`
- [ ] `cargo nextest run -p taskrock --locked -E 'binary(approval_vectors)'` exits 0, its output has no `pending size`, and `git grep -n '"size"' -- crates/taskrock/tests/approval_vectors.rs` exits 1 (`size` is no longer in `PENDING`)
- [ ] `cargo run --locked --quiet -p taskrock -- check crates/taskrock/fixtures/draft-size --json | jq -e '[.issues[] | select(.size != null) | .key] == ["T01"]'` exits 0
- [ ] `cargo run --locked --quiet -p taskrock -- check crates/taskrock/fixtures/draft-good --json | diff - crates/taskrock/fixtures/draft-json/expected.json` exits 0 with no output
- [ ] `test "$(git diff --name-only origin/main...HEAD | grep -c '^crates/taskrock/fixtures/draft-json/expected\.json$')" = 1 && git diff origin/main...HEAD -- crates/taskrock/fixtures/draft-json/expected.json | grep -c '^[-+] *"\(hash\|digest\)"'` prints `0` (the file is regenerated, so it is in the diff, and no hash or digest line changed)
- [ ] `cargo nextest run -p taskrock --locked -E 'binary(layout)'` exits 0
- [ ] `mise run check` exits 0

## Out of scope

- Updating `Size` of an issue that already exists on GitHub.
- Any use of the size in `ready` or in the goal skill.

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
