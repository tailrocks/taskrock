+++
key = "E-REL70"
title = "Release taskrock 0.7.0"
type = "Epic"
parent = "INIT"
milestone = "v0.7.0"
+++
## Outcome

- The version pull request for 0.7.0 is merged.
- The owner pushes the tag `v0.7.0` and verifies the release and the tap formula.

## Decisions already made

- The release ships the epic "Large-plan rules: `check` rules and the marks gate". It adds no code.
- The review package and the skill are released after it, because both pin this version.

## Not yet specified

None.

## Out of scope

- Any code change other than the version files.

## Done when

- [ ] `gh api repos/tailrocks/taskrock/issues/<number of this issue>/sub_issues --paginate --jq '[.[] | select(.state == "open")] | length'` prints `0`
- [ ] `gh release view v0.7.0 -R tailrocks/taskrock --json tagName,isImmutable --jq '[.tagName,.isImmutable] | @tsv'` prints `v0.7.0` and `true`
