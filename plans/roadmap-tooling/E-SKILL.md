+++
key = "E-SKILL"
title = "The taskrock-plan skill for large plans"
type = "Epic"
parent = "INIT"
milestone = "v0.7.0"
+++
## Outcome

- The skill `taskrock-plan` has a path for large plans (a planning branch, one subagent for each epic, schema files and lineage, the review-marks loop and a resumable apply), and the plugin version and the required tool version are raised together to 0.7.0.

## Decisions already made

- Order: the tool is released first (0.7.0), then the plugin raises the tool version that its skills and CI require. The plugin repository says so in its `AGENTS.md`.
- A change to a skill bumps `VERSION`, every manifest and `CHANGELOG.md` in the same pull request.
- The small-plan path of the skill (under about 40 issues) does not change.

## Not yet specified

None.

## Out of scope

- The skills `taskrock-goal`, `taskrock-issue`, `taskrock-triage` and `taskrock-setup`.

## Done when

- [ ] `gh api repos/tailrocks/taskrock/issues/<number of this issue>/sub_issues --paginate --jq '[.[] | select(.state == "open")] | length'` prints `0`
- [ ] `gh api -H "Accept: application/vnd.github.raw" repos/tailrocks/taskrock-plugins/contents/plugins/taskrock/skills/taskrock-plan/SKILL.md | grep -c 'taskrock-review'` prints `1` or more
