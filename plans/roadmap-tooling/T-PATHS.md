+++
key = "T-PATHS"
title = "`check` refuses a body that names a file of the draft"
type = "Task"
parent = "E-RULES"
blocked_by = ["T-BUILDS", "T-WAVE", "T-DEAD", "T-OWNER"]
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

`taskrock check` refuses an issue body that names a file of the draft folder, the draft folder itself, or a path that `plan.toml` forbids. A builder has only the issue, so such a pointer leads nowhere.

## Decisions already made

- `crates/taskrock/src/draft.rs`: `Plan` gets `pub forbid_paths: Vec<String>`, read from the optional `plan.toml` key `forbid_paths = ["redesign/plans/"]` (`RawPlan.forbid_paths: Vec<String>` with `#[serde(default)]`). An empty string in it is `Error::Draft` with the message `forbid_paths must not hold an empty string`. `Draft` gets `pub root: String` (the folder as it was given to `read`) and `pub files: Vec<String>` (the paths relative to the folder, with `/`, of every issue file and of every file of `Draft.shared_files`, written as `_shared/<path>`; never a file under a folder that starts with `.`, and not `plan.toml`). Update the literals of `Draft` in tests with `root: String::new(), files: Vec::new()` and the literals of `Plan` with `forbid_paths: Vec::new()`.
- New file `crates/taskrock/src/draft/check/paths.rs` with `pub(super) fn paths(draft: &Draft, out: &mut Vec<Finding>)`, called from `check` after `deadlocks`. For each issue it looks for, in the body, outside nothing (code spans and fences count too):
  - each entry of `draft.files`, and `draft.root` and its canonical absolute form when they hold an ASCII letter or digit, as a whole path: the character before the match is not an ASCII letter, digit, `-`, `_`, `.` or `/`, and the character after it is not an ASCII letter, digit, `-` or `_`. So `CHANGELOG.md` is not a match for a draft file `G.md`;
  - each entry of `plan.forbid_paths` as a plain substring.
- The messages, in the file of the issue, one for each distinct path: `the body names <path>, a file of the draft folder. A builder cannot read it: write what it says into the body`, and for a forbidden path `the body names <path>, which plan.toml lists in forbid_paths. Write what it says into the body`.
- Tests, binary, in `crates/taskrock/tests/check_paths.rs`, with drafts in a `Scratch` folder (copy `fixtures/draft-good` bodies and routing): `a_body_that_names_an_issue_file_is_refused` (the body of `T01.md` has `see 01-a/T02.md`, with that file present: the line with `01-a/T02.md`); `a_body_that_names_a_shared_file_is_refused` (`_shared/x.md` exists and the body names it); `a_forbidden_path_is_refused` (`forbid_paths = ["redesign/plans/"]` and a body that names `redesign/plans/07.md`); `a_longer_name_is_not_a_match` (the body names `CHANGELOG.md` and the draft has `G.md`: `OK`); `the_draft_folder_is_refused` (the body names the folder path that the test passes to `check`).
- Docs: `docs/structure.md`: the `plan.toml` description gets `forbid_paths`, and the `draft` row names `draft::check::paths::paths`. `CHANGELOG.md`, heading `## 0.8.0`: a bullet.
- Findings: every finding of this task is built with a variant of `Rule` (`crates/taskrock/src/draft/check/rule.rs`, added by the task `check --json`) through the helper `at(issue, rule, message)`: `Rule::DraftPath` (`draft-path`) and `Rule::ForbiddenPath` (`forbidden-path`). Severity error unless the text says warning. The message texts below do not change.
- Parallel work: other tasks of the initiative run at the same time and edit `draft/check.rs`, `docs/structure.md` and the `CHANGELOG.md` heading. The pull request that merges second rebases and keeps both sides; the layout test must stay green.

## Steps

1. Write the failing tests.
2. Add `forbid_paths`, `root` and `files`, and fill them in `read`.
3. Write `paths.rs` and call it from `check`.
4. Edit `docs/structure.md` and `CHANGELOG.md`.
5. Run the Done when commands.
6. List in the pull request each mutation and the test it turned red: drop the boundary test; include the files under `.` folders; skip `forbid_paths`.

## Done when

- [ ] `cargo nextest run -p taskrock --locked -E 'binary(check_paths)'` exits 0 and its summary line has `5 tests run` and no `failed`
- [ ] `cargo run --locked --quiet -p taskrock -- check crates/taskrock/fixtures/draft-good` prints `OK 4 issues` and exits 0
- [ ] `cargo nextest run -p taskrock --locked -E 'binary(layout)'` exits 0
- [ ] `mise run check` exits 0

## Out of scope

- Links to issues and URLs.
- Checking `parent` and `blocked_by`.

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
