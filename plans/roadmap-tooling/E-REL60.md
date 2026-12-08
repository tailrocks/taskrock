+++
key = "E-REL60"
title = "Release taskrock 0.6.0"
type = "Epic"
parent = "INIT"
milestone = "v0.6.0"
+++
## Outcome

- The version pull request for 0.6.0 is merged.
- The owner approves the release with one yes or no, an agent task pushes the tag `v0.6.0` and verifies the release and the tap formula.

## Decisions already made

- The release ships the epics "One draft holds a whole roadmap", "`apply` stops cleanly on a limit and resumes safely", "The approval gate: marks, plan identity and the owner allowlist" and "One case-insensitive RepoName type for every repository comparison", and the three rules of "Large-plan rules" that the ChainArgos converter needs (waves, the Done when deadlock and the owner casing: tasks `Waves as ordered milestones`, `check refuses a Done when that waits on its own issue` and `check refuses an owner spelled in two ways`). It adds no code.
- Only an administrator of the repository can create a `v*` tag (the ruleset `release-tags`): the owner approves once and pushes the tag from the owner's own shell; no agent session holds the owner's login.
- A release joins the trains: it waits only for the tasks it ships.

## Not yet specified

None.

## Out of scope

- Any code change other than the version files.

## Done when

- [ ] `gh api repos/tailrocks/taskrock/issues/<number of this issue>/sub_issues --paginate --jq '[.[].state] | length > 0 and all(. == "closed")'` prints `true` (the epic has sub-issues and every one is closed; the old form printed `0` open for an epic with no sub-issue at all, and now prints `false`)
- [ ] `gh release view v0.6.0 -R tailrocks/taskrock --json tagName,isImmutable --jq '[.tagName,.isImmutable] | @tsv'` prints `v0.6.0` and `true`
