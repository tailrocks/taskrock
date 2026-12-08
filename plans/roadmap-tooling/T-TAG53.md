+++
key = "T-TAG53"
title = "Verify the release v0.5.3 after the owner pushed its tag"
type = "Task"
parent = "E-REL53"
blocked_by = ["O-TAG53", "T-TAP"]
milestone = "v0.5.3"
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

`tailrocks/taskrock` has a published, immutable release `v0.5.3` of the commit that the version pull request merged, with the four archives, `SHA256SUMS` and `COMMIT`, and `tailrocks/homebrew-tap` has a merged pull request `taskrock 0.5.3` whose merge put the four release URLs of `v0.5.3` into `Formula/taskrock.rb`.

## Decisions already made

- This task does not start unless the last comment of the issue `Approve the release v0.5.3` by the owner is `approved`. Anything else, or no comment: give the task back and say which.
- The task never pushes a tag and no login of the owner is on the host (review round 6c, A1): the owner pushed the tag in the task `Approve the release v0.5.3`. Check first that `git ls-remote --refs origin refs/tags/v0.5.3` prints one line. No tag: give the task back and say so. Do not look for another way to create it; the ruleset `release-tags` refuses it.
- The task changes no file and opens no pull request. It ends when every Done when command passes, and its final report holds their output (no agent comments on an issue: R6-D17).
- Never edit release assets by hand and never push a second tag for the same version.

## Steps

1. Find the merged version pull request: `gh pr list -R tailrocks/taskrock --state merged --base main --search "Version: 0.5.3 in:body" --json number,mergeCommit,headRefName,body`. Require a first body line `Version: 0.5.3`, and set `MERGE` to its merge commit. Require `git show "$MERGE:Cargo.toml"` to hold `version = "0.5.3"`.
2. Wait until the `Required` job of the push run of `ci.yml` on `main` at `$MERGE` is `success`: `gh run list -R tailrocks/taskrock --workflow ci.yml --event push --branch main --commit "$MERGE" --json databaseId,conclusion`.
3. Look at the remote tag: `git ls-remote --refs --exit-code origin refs/tags/v0.5.3` must print the SHA of `$MERGE`. Another SHA, or no tag, is a blocker: stop and report it.
4. Watch the release: `gh run list -R tailrocks/taskrock --workflow release.yml --event push --branch v0.5.3 --json databaseId`, then `gh run watch <id> -R tailrocks/taskrock --exit-status`. The job `tap` waits for the owner's approval of the Environment `release-tap`: when the run shows `waiting`, report the run's address in your final report so that the owner can open it, and wait; never approve it yourself and never look for another way to the tap.
5. Wait for the pull request `taskrock 0.5.3` of the branch `velnor/formula/taskrock` in `tailrocks/homebrew-tap` to merge: `gh pr list -R tailrocks/homebrew-tap --state all --head velnor/formula/taskrock --json number,title,state,mergedAt`.
6. Run the Done when commands and put their output in your final report.

## Done when

- [ ] `gh release view v0.5.3 -R tailrocks/taskrock --json tagName,isDraft,isPrerelease,isImmutable --jq '[.tagName,.isDraft,.isPrerelease,.isImmutable] | @tsv'` prints `v0.5.3`, `false`, `false` and `true`
- [ ] `D=$(mktemp -d) && gh release download v0.5.3 -R tailrocks/taskrock -p '*x86_64-unknown-linux-gnu.tar.gz' -p COMMIT -D "$D" && gh attestation verify "$D"/*.tar.gz -R tailrocks/taskrock --signer-workflow tailrocks/taskrock/.github/workflows/release.yml --source-ref refs/tags/v0.5.3 --source-digest "$(tr -d '\n' < "$D/COMMIT")" --deny-self-hosted-runners >/dev/null; r=$?; rm -rf "$D"; test $r -eq 0` exits 0 (the archive carries an attestation made by `release.yml` for the tag `v0.5.3` and the commit in `COMMIT`: an attestation of a pull request build or of another tag is refused)
- [ ] `gh api repos/tailrocks/taskrock/git/ref/tags/v0.5.3 --jq .object.type` prints `commit`
- [ ] `gh pr list -R tailrocks/homebrew-tap --state merged --head velnor/formula/taskrock --limit 5 --json title --jq '.[].title'` lists `taskrock 0.5.3`
- [ ] `gh api -H "Accept: application/vnd.github.raw" repos/tailrocks/homebrew-tap/contents/Formula/taskrock.rb | grep -c 'releases/download/v0.5.3/'` prints `4`

## Out of scope

- Any code change and the version pull request (the task `Release taskrock 0.5.3`).
- Editing the ruleset, the release workflow or the tap.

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
