+++
key = "O-TAG60"
title = "Approve the release v0.6.0"
type = "Task"
parent = "E-REL60"
blocked_by = ["T-REL60"]
milestone = "v0.6.0"
agent = "Owner"
+++
## Outcome

The owner has answered `approved` or `refused` for the release `v0.6.0`. An `approved` lets the agent task `Push the tag v0.6.0 and verify the release` push the tag of the version pull request that the manager merged.

## Question

Please approve or refuse the release `v0.6.0`. It is one yes or no. Only your login can create a `v*` tag (the ruleset `release-tags` lists you as its one bypass actor), so the push is run by an agent session that is signed in to `gh` as you; nothing else of the release needs you. Before it pushes, the agent checks everything else and stops when one check fails: the merged version pull request has the first body line `Version: 0.6.0`, its merge commit holds `version = "0.6.0"` in `Cargo.toml`, the `Required` job of the push run of `ci.yml` at that commit is `success`, and `refs/tags/v0.6.0` does not exist or points at that commit.

1. Open the version pull request that the task `Release taskrock 0.6.0` merged and read its changelog bullets.
2. Comment on this issue with the one word `approved`, or with `refused: <the reason>`.
3. After the agent pushes the tag it comments the address of the `release.yml` run here. Open it and approve the deployment of the Environment `release-tap` (one click): the job `tap` waits for it, and only then opens and merges the formula pull request of the tap.

## Why it matters

The review package, the skill and every user of `taskrock` install the released binary. The skill `taskrock-plan` checks the version of the tool, and the plugin repository raises its required version only after this release exists. A tag cannot be taken back: the release is immutable and the Homebrew tap formula follows it. The agent does the checking and the pushing; your answer is the one thing that only you can give.

## Recommended answer

`approved`, when the changelog bullets of the pull request say what you expect.

## Done when

- [ ] `gh issue view <number of this issue> --json comments --jq '[.comments[] | select(.author.login == "<owner login>") | .body] | last'` prints `approved` or a line that starts with `refused:`
