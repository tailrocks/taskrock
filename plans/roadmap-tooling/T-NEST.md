+++
key = "T-NEST"
title = "Read a draft recursively and skip folders that start with a dot or an underscore"
type = "Task"
parent = "E-DRAFT"
blocked_by = ["T-JSON", "T-CFGCHK", "T-REPO2", "T-SIZE"]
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

`taskrock check` and `taskrock apply` read the `.md` files of a draft in its subfolders. The `file` of an issue is its path relative to the draft folder, with `/` as separator. A folder whose name starts with `.` or `_` is skipped with everything below it.

## Decisions already made

- Edit `crates/taskrock/src/draft/parse.rs`, function `issue_names`: make it recursive through a private `fn collect(root: &Path, dir: &Path, out: &mut Vec<String>) -> Result<(), Error>`. For each entry of `dir`: a real directory whose name does not start with `.` or `_` is entered; a real file with the extension `md` is pushed as its path relative to `root` with components joined by `/`. Anything else, symlinks included, is skipped (`DirEntry::file_type` does not follow a symlink). `read` still sorts the names, now by relative path.
- `plan.toml` is read only at the root. A `.md` file at any depth that does not start with a line `+++` is an `Error::Draft` named by its relative path, as at the root today.
- No other module changes: `DraftIssue.file` already holds the name, the duplicate-key finding names the first file by that name (`key T1 is also used in 01-a/E1/T1.md`), and `creation_order` keeps the order of `draft.issues`.
- New fixture `crates/taskrock/fixtures/draft-nested/`: `plan.toml` (id `nested`, repo `tailrocks/holla`, the project `https://github.com/orgs/tailrocks/projects/7`, milestone `M1 Export`), `01-a/I1.md` (an Initiative), `01-a/E1/E1.md` (an Epic, parent `I1`), `01-a/E1/T1.md` (a Task, parent `E1`), `02-b/T2.md` (a Task, parent `E1`, `blocked_by = ["T1"]`), `_shared/note.md` (plain text with no front matter), `.review/marks.json` (the text `{}`), `.hidden/bad.md` (plain text with no front matter). Copy the bodies and the routing keys of `fixtures/draft-good`.
- Tests:
  - unit tests in `crates/taskrock/src/draft/parse/tests.rs` (keep it at most 150 lines, else a sibling `nested_tests.rs` listed in `docs/structure.md`): `read` of `draft-nested` returns the four issues with the files `01-a/E1/E1.md`, `01-a/E1/T1.md`, `01-a/I1.md` and `02-b/T2.md` in that order; a symlink to a folder is not entered (create it in a `Scratch` folder on unix only, with `#[cfg(unix)]`).
  - binary tests in `crates/taskrock/tests/check_nested.rs`: `a_nested_draft_is_ok` (`check fixtures/draft-nested` prints `OK 4 issues`, exit 0); `a_duplicate_key_across_folders_names_both_files` (copy the fixture to a `Scratch` folder, add `02-b/dup.md` with the key `T1`; exit 1; standard output has the line `02-b/dup.md: key T1 is also used in 01-a/E1/T1.md`); `skipped_folders_are_not_parsed` (the `.hidden/bad.md` of the fixture does not cause an error).
- Docs: `docs/structure.md`, section "A draft": replace "Each other `.md` file is one issue" by "Each other `.md` file, in the folder and in its subfolders, is one issue. A folder whose name starts with `.` or `_` is skipped"; add `draft-nested` to the fixtures paragraph. `CHANGELOG.md`, heading `## 0.6.0`: a bullet for subfolders and the skip rule.
- Findings: every finding of this task is built with a variant of `Rule` (`crates/taskrock/src/draft/check/rule.rs`, added by the task `check --json`) through the helper `at(issue, rule, message)`: a file that does not parse is `Rule::Parse` (the lenient read of the `check --json` task); the duplicate-key finding keeps `Rule::DuplicateKey`. Severity error unless the text says warning. The message texts below do not change.
- The story file. When `_shared/story.md` exists, `check --json` prints `plan.story` as `{ "path": "_shared/story.md", "hash": "sha256:...", "text": "<the file text>" }` (null when absent), and `PlanIdentity` gets the optional field `story` (the SHA-256 of the file text, `skip_serializing_if` while absent: the closed set of `docs/approval-hash.md` section 1), so a change of the story changes `plan.hash` and a plan without a story file keeps the `plan.hash` it had. Delete `"story"` from `PENDING` in `crates/taskrock/tests/approval_vectors.rs` so that the case `story-present` runs; this task adds no case to the vectors file. The core reads nothing else of the file; the review app reads its headings. Add `_shared/story.md` to the fixture `draft-nested` and the tests `a_story_is_in_the_json`, `a_story_changes_the_plan_hash` and `no_story_is_null` in `check_nested.rs` (`no_story_is_null` also checks that the `plan.hash` of `draft-good` is the one in `fixtures/draft-json/expected.json` as before this task). Regenerate `fixtures/draft-json/expected.json` for `plan.story` with the command of the `check --json` task; after a rebase onto a task that also regenerated it, run the command again instead of merging the file by hand. The expected counts in the Done when do not change.

## Steps

1. Create the fixture folder.
2. Write the failing tests.
3. Make `issue_names` recursive.
4. Edit `docs/structure.md` and `CHANGELOG.md`.
5. Run the Done when commands.
6. List in the pull request each mutation and the test it turned red: enter folders that start with `_`; join the path with the OS separator; skip nothing.

## Done when

- [ ] `cargo run --locked --quiet -p taskrock -- check crates/taskrock/fixtures/draft-nested` prints `OK 4 issues` and exits 0
- [ ] `cargo run --locked --quiet -p taskrock -- check crates/taskrock/fixtures/draft-nested --json | jq -r '[.issues[].file] | join(",")'` prints `01-a/E1/E1.md,01-a/E1/T1.md,01-a/I1.md,02-b/T2.md`
- [ ] `cargo nextest run -p taskrock --locked -E 'binary(check_nested)'` exits 0 and its summary line has `3 tests run` and no `failed`
- [ ] `cargo nextest run -p taskrock --locked -E 'binary(approval_vectors)'` exits 0 and its output has no `pending story`
- [ ] `cargo nextest run -p taskrock --locked -E 'binary(layout)'` exits 0
- [ ] `mise run check` exits 0

## Out of scope

- The `project` key and the configs (the next tasks).
- Any new rule, and embed sources: the folder `_shared` is only skipped here.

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
