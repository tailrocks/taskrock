+++
key = "E-CASE"
title = "One case-insensitive RepoName type for every repository comparison"
type = "Epic"
parent = "INIT"
milestone = "v0.6.0"
+++
## Outcome

- A type `RepoName` exists whose equality, order and hash ignore the ASCII case of the owner and the name.
- The draft, `apply`, `setup`, `stack` and `ready` compare repositories through it, so the issues https://github.com/tailrocks/taskrock/issues/274 and https://github.com/tailrocks/taskrock/issues/280 are fixed.
- No code compares an owner or a repository as a plain `String` any more.

## Decisions already made

- GitHub owner and repository names are case-insensitive. The first fix, in `IssueLink`, left the same bug in `setup/repos.rs` and in `apply/links.rs` because repository identity was a `String` that each site compared by hand. The enabling condition is the `String`, so the fix is a type and the removal of the hand-written comparisons.
- The type lives in `crates/taskrock/src/link/repo.rs`. The work is three tasks in this order: add the type, migrate the draft and `apply`, migrate `setup`, `stack` and `ready`.

## Not yet specified

None.

## Out of scope

- Comparisons that are already case-insensitive and correct (`pr status` review rules, `github/items.rs`) are not rewritten.
- `IssueLink` keeps its public `owner` and `repo` strings.

## Done when

- [ ] `gh api repos/tailrocks/taskrock/issues/<number of this issue>/sub_issues --paginate --jq '[.[] | select(.state == "open")] | length'` prints `0`
- [ ] `git grep -nE '\.(repo|owner) *(==|!=) ' -- crates/taskrock/src ':!*tests*'` exits 1 with no output
