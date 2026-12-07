+++
key = "T-REPO1"
title = "Add the case-insensitive `RepoName` type"
type = "Task"
parent = "E-CASE"
blocked_by = ["T-DOC"]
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

`taskrock::link::RepoName` exists with equality, order and hash that ignore ASCII case, and `IssueLink::repo_name()` and `IssueLink::of(&RepoName, u64)` convert to and from it. No other code uses it yet.

## Decisions already made

- New file `crates/taskrock/src/link/repo.rs`. `crates/taskrock/src/link.rs` declares it with `mod repo;` and re-exports it with `pub use repo::RepoName;`. Module files are named after the module and there is no `mod.rs`.
- The type:
  - `#[derive(Debug, Clone)] pub struct RepoName { owner: String, name: String }`, both fields private.
  - `pub fn new(owner: &str, name: &str) -> Self`.
  - `pub fn owner(&self) -> &str` and `pub fn name(&self) -> &str`, in the spelling that was given.
  - `pub fn api_path(&self) -> String` returns `repos/{owner}/{name}`.
  - `impl std::str::FromStr for RepoName` with `type Err = Error`. It accepts exactly `owner/name`: one `/`, both parts non-empty, no whitespace, no `?` and no `#`. It returns `Error::Link(text.to_owned())` otherwise. It reuses the private function `parse_name` of `link.rs`; change it to `pub(super) fn parse_name`.
  - `impl std::fmt::Display` prints `owner/name` in the spelling that was given.
  - `PartialEq`, `Eq`, `PartialOrd`, `Ord` and `Hash` are written by hand and ignore ASCII case in both parts. `Hash` hashes the lower-cased owner and name, as `IssueLink` does.
- `IssueLink` gets `pub fn repo_name(&self) -> RepoName` and `pub fn of(repo: &RepoName, number: u64) -> Self` (it copies the owner and the name as given). Its own `PartialEq`, `Ord` and `Hash` stay as they are.
- `link.rs` must stay at most 400 lines. The new code is in `repo.rs`.
- Tests are in the new file `crates/taskrock/src/link/repo_tests.rs`, declared in `link.rs` with `#[cfg(test)] mod repo_tests;` and listed in the sibling list of `docs/structure.md` after `src/link/pull_tests.rs`. Every test function name starts with `repo_name_`. The tests are:
  - `Taskrock/Holla` equals `tailrocks/holla`, and a `HashSet` and a `BTreeMap` hold one entry for both spellings.
  - Two names that differ in more than case are not equal, and `a/b` orders before `a/c` whatever the case.
  - `Display` keeps the given spelling.
  - `FromStr` rejects `a`, `a/b/c`, `/b`, `a/`, `a b/c` and `a/b#1` with `Error::Link`, and accepts `a/b`.
  - `IssueLink::of(&repo, 7).repo_name() == repo`.
- Doc and changelog: `docs/structure.md` gets the row text for `link` ("...and `RepoName`, a repository name that ignores ASCII case") and the new test file in the list. `CHANGELOG.md` gets the heading `## 0.6.0` at the top when it is missing, and one bullet: "`RepoName` is a repository name that compares ignoring ASCII case. It becomes the type of every repository comparison, which fixes https://github.com/tailrocks/taskrock/issues/274 and https://github.com/tailrocks/taskrock/issues/280." The two issues are fixed by the later tasks of this epic.

## Steps

1. Write the failing tests of `repo_tests.rs`.
2. Add `repo.rs` with the type and its impls, and make `parse_name` `pub(super)`.
3. Add `IssueLink::repo_name` and `IssueLink::of` in `link.rs`, the `mod` and `pub use` lines, and the test module line.
4. Edit `docs/structure.md` and `CHANGELOG.md` as decided.
5. Run the Done when commands, then `mise run check`.
6. In the pull request, list each mutation and the test it turned red: drop `to_ascii_lowercase` in `Hash`; compare the owner only; accept `a/b/c`.

## Done when

- [ ] `cargo nextest run -p taskrock --locked -E 'test(repo_name_)'` exits 0 and its summary line has `passed` and no `failed`
- [ ] `cargo nextest run -p taskrock --locked -E 'binary(layout)'` exits 0
- [ ] `grep -c 'src/link/repo_tests.rs' docs/structure.md` prints `1`
- [ ] `test "$(wc -l < crates/taskrock/src/link.rs)" -le 400` exits 0
- [ ] `mise run check` exits 0

## Out of scope

- Using the type anywhere except its own tests.
- Changing the fields or the comparisons of `IssueLink`, `PullLink` and `ProjectLink`.
