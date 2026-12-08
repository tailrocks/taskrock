+++
key = "E-REL70"
title = "Release taskrock 0.7.0"
type = "Epic"
parent = "INIT"
milestone = "v0.7.0"
+++
## Outcome

- The version pull request for 0.7.0 is merged.
- The owner approves the release with one yes or no, an agent task pushes the tag `v0.7.0` and verifies the release and the tap formula.

## Decisions already made

- The release ships the epics "Draft quality", "The review app" and "The computed timeline and the cut simulator". It adds no code. Of the large-plan rules, embeds, `builds` and the draft path rule wait for 0.8.0: the first review and the first apply of a roadmap need none of them. Waves, the Done when deadlock and the owner casing are in 0.6.0 because the converter of the ChainArgos roadmap needs them.
- The skill is released after it, because it pins this version.
- A release joins the trains: it waits only for the tasks it ships.

## Not yet specified

None.

## Out of scope

- Any code change other than the version files.

## Done when

- [ ] `gh api repos/tailrocks/taskrock/issues/<number of this issue>/sub_issues --paginate --jq '[.[].state] | length > 0 and all(. == "closed")'` prints `true` (the epic has sub-issues and every one is closed; the old form printed `0` open for an epic with no sub-issue at all, and now prints `false`)
- [ ] `gh release view v0.7.0 -R tailrocks/taskrock --json tagName,isImmutable --jq '[.tagName,.isImmutable] | @tsv'` prints `v0.7.0` and `true`
