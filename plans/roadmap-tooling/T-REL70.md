+++
key = "T-REL70"
title = "Release taskrock 0.7.0"
type = "Task"
parent = "E-REL70"
blocked_by = ["T-REL60", "T-RELWF", "T-RVE2E", "T-RVCUT", "T-RECEIPT", "T-RECEIPT2", "T-ADOPT", "T-QUALITY", "T-RISKS", "O-RECEIPT", "O-CRED"]
milestone = "v0.7.0"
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

A pull request of `tailrocks/taskrock` against `main` sets the version to `0.7.0` in every place that held `0.6.0`, its body starts with `Version: 0.7.0`, and its checks pass on its head, so the manager can merge it. The owner's approval, the tag and the release are the two tasks that follow.

## Decisions already made

- The version is `0.7.0`. Settle it first: `gh api -H "Accept: application/vnd.github.raw" repos/tailrocks/taskrock/contents/Cargo.toml | grep -m1 '^version'` must print `version = "0.6.0"`, and `git ls-remote --exit-code --tags origin refs/tags/v0.7.0` must exit `2` with no output. When either is different, give the task back with the values you saw. Settle one more thing: the release must carry a build attestation, because the apply workflow of the first ChainArgos apply pins the archive by SHA-256 and the owner checks the attestation (`gh attestation verify`). `git grep -c 'attest' -- .github/workflows/release.yml` must print a number above `0`. When the file is missing or has no `attest`, give the task back and say so: no file of this pull request can fix it, and the tag task would fail its attestation box.
- The pull request changes exactly these seven files and nothing else:
  - `Cargo.toml`: `[workspace.package] version = "0.7.0"`.
  - `Cargo.lock`: only the version line of the `taskrock` package (run `cargo update -p taskrock --offline`).
  - `crates/taskrock/tests/cli.rs`: the literal in `version_prints_name_and_version` becomes `taskrock 0.7.0`.
  - `.velnor/rust-metadata.json`: run `mise exec -- velnor-gen --root . generate` after the three edits above. Its diff changes only the `taskrock` version and the digest of the root `Cargo.toml`.
  - `README.md`: the mise example line `tag:v0.6.0` becomes `tag:v0.7.0`.
  - `docs/setup.md`: the third line becomes `This page describes version 0.7.0.`
  - `CHANGELOG.md`: the heading `## 0.7.0` already holds the bullets that the tasks of this release added. Check that it is the first heading and that it has a bullet for each of: the quality rules, the `Risks` section, the signed receipt, the adoption rule and `--only-owner`, the computed timeline and the cut simulator, and the review app (`packages/taskrock-review`). Add a bullet for each that is missing and no other bullet
- The pull request pushes no tag.
- The first line of the pull request body is `Version: 0.7.0`. Its last line is `Closes #<number of this issue>`.
- Commit with `git commit -s -m "chore(release): 0.7.0"`.

## Steps

1. Fetch and switch to the branch `feat/issue-<number>`, update it onto `origin/main`, and run the three preflight commands of Decisions.
2. Run `git grep -n '0.6.0' -- . ':!CHANGELOG.md'` to find every literal of the old version.
3. Edit the five files of Decisions other than `.velnor/rust-metadata.json` and `CHANGELOG.md`.
4. Edit `CHANGELOG.md` as decided.
5. Run `mise exec -- velnor-gen --root . generate` and read the diff of `.velnor/rust-metadata.json`.
6. Run `mise run check`, commit and push.
7. Write the pull request body with `Version: 0.7.0` as its first line, then the sections Why, What, Proof and Done when, then `Closes #<number of this issue>`. Run every Done when command and put its output in Proof.

## Done when

- [ ] `git diff --name-only origin/main...HEAD | LC_ALL=C sort` prints exactly `.velnor/rust-metadata.json`, `CHANGELOG.md`, `Cargo.lock`, `Cargo.toml`, `README.md`, `crates/taskrock/tests/cli.rs` and `docs/setup.md`, one per line
- [ ] `cargo run --locked --quiet -p taskrock -- --version` prints `taskrock 0.7.0`
- [ ] `git grep -n '0.6.0' -- . ':!CHANGELOG.md'` exits 1 with no output
- [ ] `test "$(git grep -c 'attest' -- .github/workflows/release.yml)" -ge 1` exits 0 (the release workflow attests the archives)
- [ ] `grep -c '^## 0.7.0$' CHANGELOG.md` prints `1`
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
risk = ["ci-trust"]
```
