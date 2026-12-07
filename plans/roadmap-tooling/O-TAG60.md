+++
key = "O-TAG60"
title = "Push the tag v0.6.0 and verify the release"
type = "Task"
parent = "E-REL60"
blocked_by = ["T-REL60"]
milestone = "v0.6.0"
agent = "Owner"
+++
## Outcome

`tailrocks/taskrock` has a published, immutable release `v0.6.0` of the commit that the version pull request merged, with the four archives, `SHA256SUMS` and `COMMIT`, and `tailrocks/homebrew-tap` has a merged pull request `taskrock 0.6.0` whose merge put the four release URLs of `v0.6.0` into `Formula/taskrock.rb`.

## Question

Please push the tag and verify the release. Only you can create `v*` tags (the ruleset `release-tags`). In a clone of `tailrocks/taskrock` whose `origin` is that repository, with `gh` signed in as the owner:

1. Find the merged version pull request: `gh pr list -R tailrocks/taskrock --state merged --base main --search "Version: 0.6.0 in:body" --json number,mergeCommit,headRefName,body`. Require a first body line `Version: 0.6.0`, and set `MERGE` to its merge commit. Require `git show "$MERGE:Cargo.toml"` to hold `version = "0.6.0"`.
2. Wait until the `Required` job of the push run of `ci.yml` on `main` at `$MERGE` is `success`: `gh run list -R tailrocks/taskrock --workflow ci.yml --event push --branch main --commit "$MERGE" --json databaseId,conclusion`.
3. Look at the remote tag: `git ls-remote --refs --exit-code origin refs/tags/v0.6.0`. Exit 2 means it is absent: push it with `git push --no-follow-tags origin "$MERGE:refs/tags/v0.6.0"`. The same SHA means go on. Another SHA is a blocker: stop and write it in this issue.
4. Watch the release: `gh run list -R tailrocks/taskrock --workflow release.yml --event push --branch v0.6.0 --json databaseId`, then `gh run watch <id> -R tailrocks/taskrock --exit-status`.
5. Wait for the pull request `taskrock 0.6.0` of the branch `velnor/formula/taskrock` in `tailrocks/homebrew-tap` to merge: `gh pr list -R tailrocks/homebrew-tap --state all --head velnor/formula/taskrock --json number,title,state,mergedAt`.

Do not edit release assets by hand and do not push a second tag for the same version.

## Why it matters

The review package, the skill and every user of `taskrock` install the released binary. The skill `taskrock-plan` checks the version of the tool, and the plugin repository raises its required version only after this release exists.

## Recommended answer

Do the five items in that order. A release that fails and cannot be repaired by rerunning the failed jobs is a Bug under the initiative, not a reason to bypass the ruleset.

## Done when

- [ ] `gh release view v0.6.0 -R tailrocks/taskrock --json tagName,isDraft,isPrerelease,isImmutable --jq '[.tagName,.isDraft,.isPrerelease,.isImmutable] | @tsv'` prints `v0.6.0`, `false`, `false` and `true`
- [ ] `gh api repos/tailrocks/taskrock/git/ref/tags/v0.6.0 --jq .object.type` prints `commit`
- [ ] `gh pr list -R tailrocks/homebrew-tap --state merged --head velnor/formula/taskrock --limit 5 --json title --jq '.[].title'` lists `taskrock 0.6.0`
- [ ] `gh api -H "Accept: application/vnd.github.raw" repos/tailrocks/homebrew-tap/contents/Formula/taskrock.rb | grep -c 'releases/download/v0.6.0/'` prints `4`
