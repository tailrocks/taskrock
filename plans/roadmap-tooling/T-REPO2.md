+++
key = "T-REPO2"
title = "Migrate the draft and `apply` to `RepoName` and fix the sub-issue room check"
type = "Task"
parent = "E-CASE"
blocked_by = ["T-REPO1", "T-JSON", "T-CFGCHK"]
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

`Plan.repo` and `DraftIssue.repo` are `RepoName`, every repository comparison in the draft and in `apply` goes through the type, and `apply` counts case variants of one parent URL as one parent. This fixes https://github.com/tailrocks/taskrock/issues/280.

## Decisions already made

- In `crates/taskrock/src/draft.rs`: `Plan.repo: RepoName` and `DraftIssue.repo: RepoName`.
- In `crates/taskrock/src/draft/parse.rs`: `parse_plan` and `parse_issue` parse `repo` with `RepoName::from_str` and map a failure to `Error::Draft` with the message `repo must be owner/name` (the message does not change). Delete `check_repo` and `valid_repo`. `parse_issue(file, text, default_repo: &str)` keeps its signature and parses `default_repo` inside. `read` passes `&plan.repo.to_string()`.
- In `crates/taskrock/src/apply.rs`: delete `split_repo`. `plan_owner(draft)` returns `draft.plan.repo.owner().to_owned()` with no `Result`; update its callers. Build every `IssueLink` of a created or found issue with `IssueLink::of`.
- Replace every `ascii_case_key(&issue.repo)`, `ascii_case_key(&repo)` and `ascii_case_key(repo)` in `apply/milestones.rs`, `apply/existing.rs`, `apply/create.rs` by the `RepoName` itself. The key of the milestone map becomes `(RepoName, String)`, in `milestones.rs` and `create.rs`. `draft_repos` in `existing.rs` and in `milestones.rs` returns `Vec<RepoName>` and removes duplicates through a `BTreeSet<RepoName>`. `ascii_case_key` stays for link texts and is not used on a repository.
- `draft/check/body.rs`, function `starts_lowercase`: use `issue.repo.name()` instead of `rsplit('/')`.
- The fix of the issue 280, in `crates/taskrock/src/apply/links.rs`, function `check_room`: count the draft issues whose `parent` parses with `draft::links::parse` to an `IssueLink` that equals `link` (the `PartialEq` of `IssueLink` ignores case), and that are not in `existing`. Do not compare the parent text with `link.url()`.
- New test file `crates/taskrock/src/apply/links/case_room_tests.rs`, declared in `links.rs` with `#[cfg(test)] mod case_room_tests;` and listed in `docs/structure.md` in the sibling list after `src/apply/links/flow_tests.rs`. Its test `case_variants_of_one_parent_share_its_room` builds a draft with a parent link `https://github.com/TAILROCKS/HOLLA/issues/5` on one issue and `https://github.com/tailrocks/holla/issues/5` on another, answers `GET repos/TAILROCKS/HOLLA/issues/5` with `sub_issues_summary.total` 99, and expects `Error::Apply` whose text contains `has 99 sub-issues and GitHub allows 100`. Copy the setup helpers from `apply/links/milestone_room_tests.rs`.
- A second test in the same file: the same two parents at `total` 98 pass.
- A test of `apply/milestones/tests.rs` or its sibling: an issue with `repo = "Tailrocks/Holla"` and one with `repo = "tailrocks/holla"` read the milestones of that repository once and both get its milestone number. Name it `milestones_ignore_repository_case`.
- Doc: `docs/structure.md` rows of `draft` and `apply` do not change in meaning; add the new test file. `CHANGELOG.md` heading `## 0.6.0`: one bullet "`apply` counts the sub-issues of a parent once when its URL is written in two cases (https://github.com/tailrocks/taskrock/issues/280)". The pull request body has a second line `Closes tailrocks/taskrock#280` after its `Closes #<number of this issue>`.

## Steps

1. Write the three failing tests.
2. Change the types in `draft.rs` and `parse.rs`, and fix the compile errors in `check`, `coverage` and the tests that read `.repo`.
3. Delete `split_repo`, change `plan_owner`, migrate `create.rs`, `existing.rs` and `milestones.rs`.
4. Fix `check_room` in `apply/links.rs`.
5. Edit `docs/structure.md` and `CHANGELOG.md`.
6. Run the Done when commands.
7. List in the pull request each mutation and the test it turned red: compare the parent text again; use `ascii_case_key` nowhere in the milestone key.

## Done when

- [ ] `cargo nextest run -p taskrock --locked -E 'test(case_variants_of_one_parent_share_its_room) | test(milestones_ignore_repository_case)'` exits 0 and its summary line has `passed` and no `failed`
- [ ] `git grep -nE 'ascii_case_key\(&?[a-z_.]*repo' -- crates/taskrock/src` exits 1 with no output
- [ ] `git grep -n 'fn split_repo' -- crates/taskrock/src` exits 1 with no output
- [ ] `cargo nextest run -p taskrock --locked -E 'binary(layout)'` exits 0
- [ ] `mise run check` exits 0

## Out of scope

- `setup`, `stack` and `ready`: the next task.
- The `IssueLink` struct and the key of the `found` map (link texts keep `ascii_case_key`).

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
