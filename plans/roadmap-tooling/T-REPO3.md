+++
key = "T-REPO3"
title = "Migrate `setup`, `stack` and `ready` to `RepoName` and fix the linked repository check"
type = "Task"
parent = "E-CASE"
blocked_by = ["T-REPO2"]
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

`setup`, `stack` and `ready` compare repositories through `RepoName`. A project that links `Taskrock` while the config lists `taskrock` reports `exists link`, no `extra link` and makes no link call. This fixes https://github.com/tailrocks/taskrock/issues/274. No code compares `.owner` or `.repo` of a link with `==` or `!=` any more.

## Decisions already made

- `crates/taskrock/src/setup/repos.rs`: add `fn same(owner: &str, a: &str, b: &str) -> bool` that returns `RepoName::new(owner, a) == RepoName::new(owner, b)`. Replace `linked.contains(repo)` and `!wanted.repos.contains(name)` by `linked.iter().any(|name| same(&run.owner, name, repo))` and `!wanted.repos.iter().any(|repo| same(&run.owner, name, repo))`.
- `crates/taskrock/src/stack.rs`, function `check`: the refusal for another repository uses `blocker.repo_name() != item.link.repo_name()`.
- `crates/taskrock/src/ready/body.rs`, function `bodies`: the key of the `repos` map is `item.link.repo_name()` and the value is the `RepoName`; the path is `format!("{}/issues?state=open&per_page=100", repo.api_path())`. Drop the `ascii_case_key` import there when it is unused.
- Tests, in new sibling files listed in `docs/structure.md`:
  - `crates/taskrock/src/setup/repos/case_tests.rs` (declared in `repos.rs`): `a_linked_repository_with_another_case_exists` has config repos `["taskrock"]` and the project linking `Taskrock`. It expects the line `exists link` for the repository, no line that starts with `extra link`, and no call whose text contains `linkProjectV2ToRepository`. The test fails on the code before this task.
  - `crates/taskrock/src/stack/case_tests.rs` (declared in `stack.rs`): `a_blocker_in_the_same_repository_with_another_case_stacks` has a blocker `Tailrocks/Holla#1` and an item `tailrocks/holla#2`. The blocker is not refused as "in another repository".
  - `crates/taskrock/src/ready/case_tests.rs` (declared in `ready.rs`), test `items_of_one_repository_in_two_cases_share_one_listing`: two items of one repository written in two cases cause one `GET repos/tailrocks/holla/issues?state=open` call (compare the `FakeGh` calls).
- Audit: run `git grep -nE '\.(repo|owner) *(==|!=) ' -- crates/taskrock/src ':!*tests*'` and `git grep -n 'contains(repo' -- crates/taskrock/src`. Fix each hit that compares a repository or an owner. Do not touch the three comparisons that already use `eq_ignore_ascii_case` (`github/items.rs`, `pr/status/evaluate/review.rs`, `pr/status/workflow.rs`).
- Doc and changelog: `docs/structure.md` lists the three new test files; its `link` row mentions that `setup`, `stack`, `ready` and `apply` use `RepoName`. `CHANGELOG.md` heading `## 0.6.0`: one bullet "`setup` matches the linked repositories of a project to the config ignoring ASCII case (https://github.com/tailrocks/taskrock/issues/274)". The pull request body has a second line `Closes tailrocks/taskrock#274`.

## Steps

1. Write the three failing tests.
2. Change `setup/repos.rs`, `stack.rs` and `ready/body.rs`.
3. Run the audit commands and fix each hit.
4. Edit `docs/structure.md` and `CHANGELOG.md`.
5. Run the Done when commands.
6. List in the pull request each mutation and the test it turned red: compare the two names with `==` again in `repos.rs`; compare `blocker.owner` and `item.link.owner` again.

## Done when

- [ ] `cargo nextest run -p taskrock --locked -E 'test(a_linked_repository_with_another_case_exists) | test(a_blocker_in_the_same_repository_with_another_case_stacks) | test(items_of_one_repository_in_two_cases_share_one_listing)'` exits 0 and its summary line has `passed` and no `failed`
- [ ] `git grep -nE '\.(repo|owner) *(==|!=) ' -- crates/taskrock/src ':!*tests*'` exits 1 with no output
- [ ] `git grep -n 'contains(repo' -- crates/taskrock/src` exits 1 with no output
- [ ] `cargo nextest run -p taskrock --locked -E 'binary(layout)'` exits 0
- [ ] `mise run check` exits 0

## Out of scope

- The draft and `apply` (the previous task).
- Rewriting the three comparisons that already ignore case.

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
