+++
key = "T-REL53"
title = "Release taskrock 0.5.3"
type = "Task"
parent = "E-REL53"
milestone = "v0.5.3"
blocked_by = ["T-RELWF"]
agent = "tailrocks-mechanic"
runtime = "claude"
model = "claude-sonnet-5-5"
effort = "medium"
review_agent = "tailrocks-code-reviewer"
review_runtime = "codex"
review_model = "gpt-6.2-sol"
review_effort = "medium"
+++
## Outcome

A pull request of `tailrocks/taskrock` against `main` sets the version to `0.5.3` in every place that held `0.5.2`, its body starts with `Version: 0.5.3`, and its checks pass on its head, so the manager can merge it. The owner's approval, the tag and the release are the two tasks that follow.

## Decisions already made

- The version is `0.5.3`. Settle it first: `gh api -H "Accept: application/vnd.github.raw" repos/tailrocks/taskrock/contents/Cargo.toml | grep -m1 '^version'` must print `version = "0.5.2"`, and `git ls-remote --exit-code --tags origin refs/tags/v0.5.3` must exit `2` with no output. When either is different, give the task back with the values you saw.
- The pull request changes exactly these seven files and nothing else:
  - `Cargo.toml`: `[workspace.package] version = "0.5.3"`.
  - `Cargo.lock`: only the version line of the `taskrock` package (run `cargo update -p taskrock --offline`).
  - `crates/taskrock/tests/cli.rs`: the literal in `version_prints_name_and_version` becomes `taskrock 0.5.3`.
  - `.velnor/rust-metadata.json`: run `mise exec -- velnor-gen --root . generate` after the three edits above. Its diff changes only the `taskrock` version and the digest of the root `Cargo.toml`.
  - `README.md`: the mise example line `tag:v0.5.2` becomes `tag:v0.5.3`.
  - `docs/setup.md`: the third line becomes `This page describes version 0.5.3.`
  - `CHANGELOG.md`: add the heading `## 0.5.3` above `## 0.5.2`, with one bullet for each `fix` commit of `git log --format=%s v0.5.2..origin/main` (read each commit with `git show` and write what a user sees). The bullets are: `taskrock setup` creates the portfolio Roadmap view with no visible fields, so it no longer fails with "visible fields not supported" (https://github.com/tailrocks/taskrock/issues/260); link comparison ignores the ASCII case of the owner and the repository, so `apply` no longer re-adds issues or skips statuses (https://github.com/tailrocks/taskrock/issues/261); `pr status` reads a null Codex review status as pending, a failed Codex review of the exact head as terminal, defers the required checks of a draft pull request and waits for a newer required check workflow of the head. Add a bullet for any other `fix` commit that the log lists
- The pull request pushes no tag.
- The first line of the pull request body is `Version: 0.5.3`. Its last line is `Closes #<number of this issue>`.
- Commit with `git commit -s -m "chore(release): 0.5.3"`.

## Steps

1. Fetch and switch to the branch `feat/issue-<number>`, update it onto `origin/main`, and run the two preflight commands of Decisions.
2. Run `git grep -n '0.5.2' -- . ':!CHANGELOG.md'` to find every literal of the old version.
3. Edit the five files of Decisions other than `.velnor/rust-metadata.json` and `CHANGELOG.md`.
4. Edit `CHANGELOG.md` as decided.
5. Run `mise exec -- velnor-gen --root . generate` and read the diff of `.velnor/rust-metadata.json`.
6. Run `mise run check`, commit and push.
7. Write the pull request body with `Version: 0.5.3` as its first line, then the sections Why, What, Proof and Done when, then `Closes #<number of this issue>`. Run every Done when command and put its output in Proof.

## Done when

- [ ] `git diff --name-only origin/main...HEAD | LC_ALL=C sort` prints exactly `.velnor/rust-metadata.json`, `CHANGELOG.md`, `Cargo.lock`, `Cargo.toml`, `README.md`, `crates/taskrock/tests/cli.rs` and `docs/setup.md`, one per line
- [ ] `cargo run --locked --quiet -p taskrock -- --version` prints `taskrock 0.5.3`
- [ ] `git grep -n '0.5.2' -- . ':!CHANGELOG.md'` exits 1 with no output
- [ ] `grep -c '^## 0.5.3$' CHANGELOG.md` prints `1`
- [ ] `git diff --numstat origin/main...HEAD -- Cargo.lock` prints `1`, `1` and `Cargo.lock`
- [ ] `mise run check` exits 0

## Out of scope

- Pushing the tag, the release workflow and the tap.
- Any code change and any file other than the seven named in Decisions.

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
