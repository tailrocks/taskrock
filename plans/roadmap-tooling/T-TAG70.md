+++
key = "T-TAG70"
title = "Push the tag v0.7.0 and verify the release"
type = "Task"
parent = "E-REL70"
blocked_by = ["O-TAG70", "T-TAP"]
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

`tailrocks/taskrock` has a published, immutable release `v0.7.0` of the commit that the version pull request merged, with the four archives, `SHA256SUMS` (the SHA-256 of each archive) and `COMMIT`, a build attestation for each archive, and `tailrocks/homebrew-tap` has a merged pull request `taskrock 0.7.0` whose merge put the four release URLs of `v0.7.0` into `Formula/taskrock.rb`.

## Decisions already made

- This task does not start unless the last comment of the issue `Approve the release v0.7.0` by the owner is `approved`. Anything else, or no comment: give the task back and say which.
- Only the owner's login can create a `v*` tag (the ruleset `release-tags`). Check first: `gh api user --jq .id` must print `139017`. Any other number: give the task back with the number you saw. Do not look for another way around the ruleset.
- The task changes no file and opens no pull request. It ends when every Done when command passes, and its last comment on the issue holds their output.
- Never edit release assets by hand and never push a second tag for the same version.
- The apply workflow pins the archive for `x86_64-unknown-linux-gnu` (the one whose name ends in `x86_64-unknown-linux-gnu.tar.gz`). When the release has no such archive, give the task back with the output of `gh release view v0.7.0 -R tailrocks/taskrock --json assets --jq '.assets[].name'`. The last comment of this issue also holds one line `pin <archive name> <sha256 of that archive>`, which the owner task `Approve and run the first ChainArgos apply` copies into the workflow and checks against the release.

## Steps

1. Find the merged version pull request: `gh pr list -R tailrocks/taskrock --state merged --base main --search "Version: 0.7.0 in:body" --json number,mergeCommit,headRefName,body`. Require a first body line `Version: 0.7.0`, and set `MERGE` to its merge commit. Require `git show "$MERGE:Cargo.toml"` to hold `version = "0.7.0"`.
2. Wait until the `Required` job of the push run of `ci.yml` on `main` at `$MERGE` is `success`: `gh run list -R tailrocks/taskrock --workflow ci.yml --event push --branch main --commit "$MERGE" --json databaseId,conclusion`.
3. Look at the remote tag: `git ls-remote --refs --exit-code origin refs/tags/v0.7.0`. Exit 2 means it is absent: push it with `git push --no-follow-tags origin "$MERGE:refs/tags/v0.7.0"`. The same SHA means go on. Another SHA is a blocker: stop and write it in this issue.
4. Watch the release: `gh run list -R tailrocks/taskrock --workflow release.yml --event push --branch v0.7.0 --json databaseId`, then `gh run watch <id> -R tailrocks/taskrock --exit-status`. The job `tap` waits for the owner's approval of the Environment `release-tap`: when the run shows `waiting`, comment its address on the issue `Approve the release v0.7.0` and wait for the owner; never approve it yourself and never look for another way to the tap.
5. Wait for the pull request `taskrock 0.7.0` of the branch `velnor/formula/taskrock` in `tailrocks/homebrew-tap` to merge: `gh pr list -R tailrocks/homebrew-tap --state all --head velnor/formula/taskrock --json number,title,state,mergedAt`.
6. Run the Done when commands and write their output, and the `pin` line, in a comment of this issue.

## Done when

- [ ] `gh release view v0.7.0 -R tailrocks/taskrock --json tagName,isDraft,isPrerelease,isImmutable --jq '[.tagName,.isDraft,.isPrerelease,.isImmutable] | @tsv'` prints `v0.7.0`, `false`, `false` and `true`
- [ ] `gh api repos/tailrocks/taskrock/git/ref/tags/v0.7.0 --jq .object.type` prints `commit`
- [ ] `D=$(mktemp -d) && gh release download v0.7.0 -R tailrocks/taskrock -p SHA256SUMS -p '*x86_64-unknown-linux-gnu.tar.gz' -D "$D" && A=$(shasum -a 256 "$D"/*.tar.gz | cut -d' ' -f1) && grep -c "^$A " "$D/SHA256SUMS" && gh attestation verify "$D"/*.tar.gz -R tailrocks/taskrock --signer-workflow tailrocks/taskrock/.github/workflows/release.yml --source-ref refs/tags/v0.7.0 --source-digest "$(gh release download v0.7.0 -R tailrocks/taskrock -p COMMIT -O - | tr -d '\n')" --deny-self-hosted-runners >/dev/null; r=$?; rm -rf "$D"; test $r -eq 0` prints `1` and exits 0 (the archive's SHA-256 is the one in `SHA256SUMS`, and the archive carries an attestation made by `release.yml` for the tag `v0.7.0` and the commit in `COMMIT`)
- [ ] `gh pr list -R tailrocks/homebrew-tap --state merged --head velnor/formula/taskrock --limit 5 --json title --jq '.[].title'` lists `taskrock 0.7.0`
- [ ] `gh api -H "Accept: application/vnd.github.raw" repos/tailrocks/homebrew-tap/contents/Formula/taskrock.rb | grep -c 'releases/download/v0.7.0/'` prints `4`

## Out of scope

- Any code change and the version pull request (the task `Release taskrock 0.7.0`).
- Editing the ruleset, the release workflow or the tap.
