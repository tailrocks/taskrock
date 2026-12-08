+++
key = "O-ORGCFG"
title = "Protect the organization config and the apply workflow with a ruleset and CODEOWNERS"
type = "Task"
parent = "E-REVIEW"
milestone = "v0.7.0"
agent = "Owner"
+++
## Outcome

Three repositories refuse a change that you have not approved: `ChainArgos/.github` and `tailrocks/.github` (they hold `taskrock.toml`, the root of trust of `[apply]`, `require_receipt`, `signers` and `adopt_authors`) and `ChainArgos/platform` (it holds `.github/workflows/taskrock-apply.yml` and the SHA-256 of the `taskrock` binary that the workflow runs). Each has a ruleset on its default branch that requires a pull request approved by a code owner, with no bypass actor, and a `CODEOWNERS` file that names you for those files. An agent can propose a change to them and cannot merge it.

## Question

Please create the three rulesets. Only a repository admin can create a ruleset. The agent opens the `CODEOWNERS` pull requests, and you approve and merge them before you turn the rulesets on.

1. The agent opens one pull request in each of the three repositories that adds `CODEOWNERS` at the root: in the two `.github` repositories the line `/taskrock.toml @<owner login>`, in `ChainArgos/platform` the lines `/.github/workflows/taskrock-apply.yml @<owner login>` and `/CODEOWNERS @<owner login>`. Read each and merge it.
2. In each of the three repositories create a branch ruleset named `protect-apply-gate`, enforcement `Active`, target the default branch, no bypass actors (not even repository admins), rule "Require a pull request before merging" with 1 required approval and "Require review from Code Owners", and "Block force pushes".
3. From now on a change to these files is written by the agent's login and approved by you. A pull request that you author yourself cannot be approved by you: ask the agent to open it.

## Why it matters

The signed receipt and the `[apply]` rules protect against a mistake only if the file that holds them cannot be changed without you. Today nothing protects `<organization>/.github/taskrock.toml`: whoever can push to it can switch `require_receipt` off or add a `signers` key. The workflow file is the other root: it pins the binary by SHA-256 and names the Environment, so a change to it changes what runs with your credential. The Environment stops a run from any branch but `main`, and this ruleset stops a change to `main` that you did not read.

## Recommended answer

Do the three items in that order. Use the same ruleset name in all three repositories. Keep the rulesets on after the roadmap's apply: the files stay the root of trust for later plans.

## Done when

- [ ] `for r in ChainArgos/.github tailrocks/.github ChainArgos/platform; do id=$(gh api repos/$r/rulesets --jq '[.[] | select(.name == "protect-apply-gate")][0].id'); gh api repos/$r/rulesets/$id --jq '[.enforcement, (.bypass_actors | length), .conditions.ref_name.include, (.rules[] | select(.type == "pull_request") | .parameters | [.required_approving_review_count >= 1, .require_code_owner_review])] | @json'; done` prints `["active",0,["~DEFAULT_BRANCH"],[true,true]]` three times (a repository with no such ruleset fails the command)
- [ ] `for r in ChainArgos/.github tailrocks/.github; do gh api -H "Accept: application/vnd.github.raw" repos/$r/contents/CODEOWNERS | grep -c '^/taskrock.toml @<owner login>$'; done` prints `1` twice, and `gh api -H "Accept: application/vnd.github.raw" repos/ChainArgos/platform/contents/CODEOWNERS | grep -c '^/.github/workflows/taskrock-apply.yml @<owner login>$'` prints `1`
