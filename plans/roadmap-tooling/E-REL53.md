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
- The task `The Homebrew tap formula and the job that bumps it on each tag` (R5-D22) adds the formula to `tailrocks/homebrew-tap` and the job that opens its pull request on each tag; the four tag tasks wait for it, because they read that pull request.
- Only an administrator of the repository can create a `v*` tag (the ruleset `release-tags`, task `Protect the release path`), and no agent session holds the owner's login. The task `Release taskrock 0.5.3` opens the version pull request, the owner task `Approve the release v0.5.3` is one yes or no and the owner's own push of the tag, and the agent task `Verify the release v0.5.3 after the owner pushed its tag` checks the release.
- A release joins the trains: it waits only for the tasks it ships, and the task `The release workflow: build, checksum and attest the archives of a tag` (R5-D17: no `release.yml` exists, so no tag of this initiative can build a release without it). It adds the workflow file, no feature.
- Round 6 (R6-D7, R6-D15): the release path is protected before anything is built on it. The owner task `Create two throwaway GitHub accounts for the gate spikes` makes the accounts that the spike `Release path spike` needs; the spike measures what a build attestation, an Environment tag rule and a code-owner ruleset do on GitHub; the owner task `Protect the release path` sets `CODEOWNERS` and a ruleset on the release files, moves the tap credential into the Environment `release-tap` and turns on immutable releases. `The release workflow` and `The Homebrew tap formula` wait for all three.

## Not yet specified

None. Both steps are written in full.

## Out of scope

- Any code change other than the version files, the changelog and the release workflow and the tap job of their own tasks.

## Done when

- [ ] `gh api repos/tailrocks/taskrock/issues/<number of this issue>/sub_issues --paginate --jq '[.[].state] | length > 0 and all(. == "closed")'` prints `true` (the epic has sub-issues and every one is closed; the old form printed `0` open for an epic with no sub-issue at all, and now prints `false`)
- [ ] `gh release view v0.5.3 -R tailrocks/taskrock --json tagName,isDraft,isImmutable --jq '[.tagName,.isDraft,.isImmutable] | @tsv'` prints `v0.5.3`, `false` and `true`
