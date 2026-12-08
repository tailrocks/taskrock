+++
key = "O-RELPROT"
title = "Protect the release path: code owners for the release files, the tap token in an Environment, immutable releases"
type = "Task"
parent = "E-REL53"
blocked_by = ["T-SPIKE-REL"]
milestone = "v0.5.3"
agent = "Owner"
+++
## Outcome

Nobody but you can change what a release of `taskrock` is built from, what is attested, or what a Homebrew user installs. In `tailrocks/taskrock` a change to the release workflow, the tap template and the `CODEOWNERS` files needs your approval, an uploaded asset of a published release cannot be replaced, and the credential that writes to `tailrocks/homebrew-tap` is a secret of an Environment that only a tag run of the release workflow reaches after you approve it. `tailrocks/homebrew-tap` accepts a change to `main` only through a pull request.

## Question

Please set the four protections below. Only a repository administrator can set a ruleset, an Environment or the immutable-releases setting, and only an owner of `tailrocks` can change an organization secret. The agent writes the `CODEOWNERS` file in a pull request and does the rest.

1. In `tailrocks/taskrock`, the agent opens a pull request that adds `.github/CODEOWNERS` (and no `CODEOWNERS` at the root or in `docs/`) with these lines, all naming you: `/.github/CODEOWNERS`, `/CODEOWNERS`, `/docs/CODEOWNERS`, `/.github/workflows/release.yml`, `/.github/tap/**`. Read it and merge it. Then create a branch ruleset `protect-release-path` on the default branch: a pull request is required with 0 required approvals, "Require review from Code Owners" on, "Dismiss stale pull request approvals when new commits are pushed" on, "Require approval of the most recent reviewable push" on, no bypass actor, block force pushes and restrict deletions. (The spike `T-SPIKE-REL` result R5 proves that a ruleset with 0 approvals asks for you only for the files above and does not make every other pull request wait for you.)
2. In `tailrocks/taskrock`, Settings, Environments: create `release-tap`. Required reviewer: you. Turn off "Allow administrators to bypass configured protection rules". Deployment branches and tags: "Selected branches and tags" with the one rule of type tag `v*` and no branch rule. Add the two secrets `TAP_DISPATCH_APP_ID` and `TAP_DISPATCH_APP_PRIVATE_KEY` to it (the App that exists; generate a new private key for it, because the old one is not readable, and delete the downloaded file). Then, in the organization secrets of `tailrocks`, remove `taskrock` from the selected repositories of `TAP_DISPATCH_APP_ID` and `TAP_DISPATCH_APP_PRIVATE_KEY` (leave the other repository; do not delete the secrets), so that no workflow file of a branch of `taskrock` can read them.
3. In `tailrocks/homebrew-tap` create a branch ruleset `protect-tap-main` on the default branch: a pull request is required with 0 required approvals, no bypass actor, block force pushes and restrict deletions. The release job merges its own formula pull request (R5-D23); a direct push to `main` fails.
4. In `tailrocks/taskrock`, Settings, General, turn on "Immutable releases" (the spike result R4 names the setting and its API path).

## Why it matters

The first apply runs a `taskrock` archive that is pinned by SHA-256 and verified against the build attestation of the release workflow. That chain is only as strong as the files that make the release: whoever can change `release.yml` decides what is attested, and whoever holds the tap App's key can change what `brew install taskrock` downloads (round 6, F7 and F11). Today the two secrets are organization secrets shared with the repository, so any workflow file on a branch of `taskrock` can read them and a pull request run receives them; the tap has no ruleset, so the token pushes to `main` directly. An Environment tied to tags releases the secrets only to a tag run, and a tag can be pushed only by you.

## Recommended answer

Do the four items in that order. Keep all four after the roadmap: they protect every later release.

## Done when

- [ ] `gh api -H "Accept: application/vnd.github.raw" repos/tailrocks/taskrock/contents/.github/CODEOWNERS | grep -cE '^(/\.github/CODEOWNERS|/CODEOWNERS|/docs/CODEOWNERS|/\.github/workflows/release\.yml|/\.github/tap/\*\*) @<owner login>$'` prints `5`, and `for p in CODEOWNERS docs/CODEOWNERS; do gh api repos/tailrocks/taskrock/contents/$p >/dev/null 2>&1 && echo "$p exists"; done` prints nothing
- [ ] `id=$(gh api repos/tailrocks/taskrock/rulesets --jq '[.[] | select(.name == "protect-release-path")][0].id'); gh api repos/tailrocks/taskrock/rulesets/$id --jq '[.enforcement, (.bypass_actors | length), (.rules[] | select(.type == "pull_request") | .parameters | [.required_approving_review_count, .require_code_owner_review, .dismiss_stale_reviews_on_push, .require_last_push_approval]), ([.rules[].type] | (index("non_fast_forward") != null and index("deletion") != null))] | @json'` prints `["active",0,[0,true,true,true],true]`
- [ ] `gh api repos/tailrocks/taskrock/environments/release-tap --jq '[([.protection_rules[] | select(.type == "required_reviewers") | [.reviewers[].reviewer.login]] | add), .can_admins_bypass, .deployment_branch_policy.custom_branch_policies] | @json'` prints `[["<owner login>"],false,true]`, and `gh api repos/tailrocks/taskrock/environments/release-tap/deployment-branch-policies --jq '[.branch_policies[] | [.name, .type]] | @json'` prints `[["v*","tag"]]`
- [ ] `gh api repos/tailrocks/taskrock/environments/release-tap/secrets --jq '[.secrets[].name] | sort | join(",")'` prints `TAP_DISPATCH_APP_ID,TAP_DISPATCH_APP_PRIVATE_KEY`, and `for s in TAP_DISPATCH_APP_ID TAP_DISPATCH_APP_PRIVATE_KEY; do gh api orgs/tailrocks/actions/secrets/$s/repositories --jq '[.repositories[].name] | index("taskrock")'; done` prints `null` twice (the organization secrets no longer reach `taskrock`)
- [ ] `id=$(gh api repos/tailrocks/homebrew-tap/rulesets --jq '[.[] | select(.name == "protect-tap-main")][0].id'); gh api repos/tailrocks/homebrew-tap/rulesets/$id --jq '[.enforcement, (.bypass_actors | length), (.rules[] | select(.type == "pull_request") | .parameters.required_approving_review_count), ([.rules[].type] | (index("non_fast_forward") != null and index("deletion") != null))] | @json'` prints `["active",0,0,true]`
- [ ] `gh api repos/tailrocks/taskrock/<the path that result R4 of the file plugins/taskrock/skills/taskrock-plan/docs/gate-spikes.md names> --jq .enabled` prints `true` (the path is the one R4 recorded; the box of a published release is `isImmutable` of `Push the tag v0.5.3 and verify the release`)
