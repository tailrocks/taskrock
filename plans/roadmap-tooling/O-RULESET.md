+++
key = "O-RULESET"
title = "Protect main of taskrock-review with the Required check"
type = "Task"
parent = "E-REVIEW"
blocked_by = ["T-RVCI"]
milestone = "v0.7.0"
agent = "Owner"
+++
## Outcome

`main` of `tailrocks/taskrock-review` accepts changes only through a pull request whose checks `Required` and `DCO` passed, and it refuses force pushes and deletion.

## Question

Please create the branch ruleset. Only an owner can change repository rules, and the check `Required` exists only after the CI task has merged.

1. Look at the ruleset of `tailrocks/taskrock-plugins` as a base: `gh api repos/tailrocks/taskrock-plugins/rulesets --jq '.[] | {id, name}'`, then `gh api repos/tailrocks/taskrock-plugins/rulesets/<id>`. When it has none, use the rules of the next item.
2. Create the same ruleset for `tailrocks/taskrock-review` with `gh api -X POST repos/tailrocks/taskrock-review/rulesets --input <file>`: target `branch`, include `~DEFAULT_BRANCH`, enforcement `active`, rules `deletion`, `non_fast_forward` and `pull_request`, and `required_status_checks` with the contexts `Required` and `DCO`.

## Why it matters

The manager merges only a pull request that `taskrock pr status` calls READY, and that command reads the required checks of the base branch. With no ruleset it waits for every check instead of the required ones.

## Recommended answer

Copy the ruleset of `taskrock-plugins` exactly and change only the repository.

## Done when

- [ ] `gh api repos/tailrocks/taskrock-review/rulesets --jq '[.[] | select(.enforcement == "active")] | length'` prints `1` or more
- [ ] `gh api repos/tailrocks/taskrock-review/rules/branches/main --jq '[.[] | select(.type == "required_status_checks") | .parameters.required_status_checks[].context] | sort | join(",")'` prints `DCO,Required`
