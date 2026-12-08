+++
key = "E-REL53"
title = "Release taskrock 0.5.3"
type = "Epic"
parent = "INIT"
milestone = "v0.5.3"
+++
## Outcome

- The version pull request for 0.5.3 is merged.
- The owner approves the release with one yes or no, an agent task pushes the tag `v0.5.3` and verifies the release and the tap formula.

## Decisions already made

- The release has no feature. It ships the fixes that are merged after 0.5.2, among them the Roadmap view fix for the issue https://github.com/tailrocks/taskrock/issues/260 and the case-insensitive link comparison for the issue https://github.com/tailrocks/taskrock/issues/261.
- Only the owner's login can create a `v*` tag (the ruleset `release-tags`). The task `Release taskrock 0.5.3` opens the version pull request, the owner task `Approve the release v0.5.3` is one yes or no, and the agent task `Push the tag v0.5.3 and verify the release` pushes the tag with the owner's `gh` login.
- A release joins the trains: it waits only for the tasks it ships.

## Not yet specified

None. Both steps are written in full.

## Out of scope

- Any code change other than the version files and the changelog.

## Done when

- [ ] `gh api repos/tailrocks/taskrock/issues/<number of this issue>/sub_issues --paginate --jq '[.[] | select(.state == "open")] | length'` prints `0`
- [ ] `gh release view v0.5.3 -R tailrocks/taskrock --json tagName,isDraft,isImmutable --jq '[.tagName,.isDraft,.isImmutable] | @tsv'` prints `v0.5.3`, `false` and `true`
