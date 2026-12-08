+++
key = "E-REL80"
title = "Release taskrock 0.8.0"
type = "Epic"
parent = "INIT"
milestone = "v0.8.0"
+++
## Outcome

- The version pull request for 0.8.0 is merged.
- The owner approves the release with one yes or no, an agent task pushes the tag `v0.8.0` and verifies the release and the tap formula.

## Decisions already made

- The release ships the epic "Plan preview: schema and API explorers" and the rest of "Large-plan rules: `check` rules" (embeds, `builds`, the draft path rule; waves, the Done when deadlock and the owner casing shipped in 0.6.0). It adds no code.
- A release joins the trains: it waits only for the tasks it ships.

## Not yet specified

None.

## Out of scope

- Any code change other than the version files.

## Done when

- [ ] `gh api repos/tailrocks/taskrock/issues/<number of this issue>/sub_issues --paginate --jq '[.[].state] | length > 0 and all(. == "closed")'` prints `true` (the epic has sub-issues and every one is closed; the old form printed `0` open for an epic with no sub-issue at all, and now prints `false`)
- [ ] `gh release view v0.8.0 -R tailrocks/taskrock --json tagName,isImmutable --jq '[.tagName,.isImmutable] | @tsv'` prints `v0.8.0` and `true`
