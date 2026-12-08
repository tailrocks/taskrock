+++
key = "O-ORGCFG"
title = "Protect the organization config and the apply gate with a ruleset and CODEOWNERS"
type = "Task"
parent = "E-REVIEW"
blocked_by = ["T-SPIKE-GATE"]
milestone = "v0.7.0"
agent = "Owner"
+++
## Outcome

Three repositories refuse a change that you have not approved: `ChainArgos/.github` and `tailrocks/.github` (they hold `taskrock.toml`, the root of trust of `[apply]`, `require_receipt`, `signers` and `adopt_authors`, and the workflow `admin-ops.yml` of the ChainArgos plan) and the new repository `ChainArgos/taskrock-gate` (it holds the one workflow `.github/workflows/taskrock-apply.yml` and `pin.json`, the SHA-256 of the `taskrock` binary that the workflow runs; it has no other workflow, no other secret and no other file that matters). Each has a ruleset on its default branch that requires a pull request approved by a code owner, dismisses an approval when a new commit is pushed, requires approval of the most recent push, has no bypass actor, and a `CODEOWNERS` file that names you for every path that can change what runs or who may sign. An agent can propose a change to them and cannot merge it, cannot add a second `CODEOWNERS` file that shadows yours, and cannot write a workflow file at all (the agents' Apps of the ChainArgos plan's `Owner access grant gate` have no `workflows` permission).

## Question

Please create the repository `ChainArgos/taskrock-gate` and the three rulesets. Only a repository admin can create a repository or a ruleset. The agent opens the `CODEOWNERS` pull requests of the two `.github` repositories, and you approve and merge them before you turn the rulesets on.

1. Create the private repository `ChainArgos/taskrock-gate` (no template, no other file than the one commit below) and push as its first commit, from your own machine, `.github/CODEOWNERS` with the single line `* @<owner login>`, and nothing else. Do not give any team or any agent a role on it other than the installation of the agents' App that item 4 of `Create the apply credential` lists. Note its numeric id: `gh api repos/ChainArgos/taskrock-gate --jq .id`.
2. The agent opens one pull request in each of `ChainArgos/.github` and `tailrocks/.github` that adds the file `.github/CODEOWNERS` (and no `CODEOWNERS` at the root or in `docs/`) with exactly these lines, read each and merge it:
   `/.github/CODEOWNERS @<owner login>`, `/CODEOWNERS @<owner login>`, `/docs/CODEOWNERS @<owner login>`, `/.github/workflows/** @<owner login>`, `/taskrock.toml @<owner login>`.
   GitHub reads the first of `.github/CODEOWNERS`, `CODEOWNERS` and `docs/CODEOWNERS` that exists and ignores the others. The file lives at the first path, and all three paths are named in it, so a pull request that adds or edits any of them needs you.
3. In each of the three repositories create a branch ruleset named `protect-apply-gate`, enforcement `Active`, target the default branch, no bypass actors (not even repository admins), rule "Require a pull request before merging" with 1 required approval, "Require review from Code Owners", "Dismiss stale pull request approvals when new commits are pushed", "Require approval of the most recent reviewable push" and "Require conversation resolution before merging", and the rules "Block force pushes" and "Restrict deletions".
4. From now on a change to these files is written by an agent's App and approved by you, or written by you inside the window procedure of the ChainArgos plan (07 N4.76): first suspend the installations of the agents' Apps and of the dispatch Apps of that organization (Settings, GitHub Apps, Installed GitHub Apps, Suspend), then turn the ruleset off, commit, turn it on, then unsuspend (you cannot approve a pull request that you author yourself, and an agent's App has Contents write on every repository it is installed on, so a ruleset that is off is a window in which it could push to `main` or replace `CODEOWNERS`; review round 6c, N2). The agent never merges these pull requests: you merge them. The agents' Apps are installed on the three repositories only after their ruleset is active.

## Why it matters

The signed receipt and the `[apply]` rules protect against a mistake only if the file that holds them cannot be changed without you. Today nothing protects `<organization>/.github/taskrock.toml`: whoever can push to it can switch `require_receipt` off or add a `signers` key. A `CODEOWNERS` file that lists only one root path is not enough: GitHub uses the first of three locations, so a pull request that adds `.github/CODEOWNERS` with no lines would replace the root file and free every path (round 6, F1). The workflow file is the other root: it names the Environment and the job order, so a change to it changes what runs with your credential. A ruleset that keeps a stale approval lets an agent push a new commit to a pull request that you approved and merge it (round 6, F2). The Environment stops a run from any ref but `main`, and this ruleset stops a change to `main` that you did not read.

## Recommended answer

Do the four items in that order. Use the same ruleset name in all three repositories. Keep the rulesets on after the roadmap's apply: the files stay the root of trust for later plans.

## Done when

- [ ] `for r in ChainArgos/.github tailrocks/.github ChainArgos/taskrock-gate; do id=$(gh api repos/$r/rulesets --jq '[.[] | select(.name == "protect-apply-gate")][0].id'); gh api repos/$r/rulesets/$id --jq '[.enforcement, (.bypass_actors | length), .conditions.ref_name.include, (.rules[] | select(.type == "pull_request") | .parameters | [.required_approving_review_count >= 1, .require_code_owner_review, .dismiss_stale_reviews_on_push, .require_last_push_approval, .required_review_thread_resolution]), ([.rules[].type] | (index("non_fast_forward") != null and index("deletion") != null))] | @json'; done` prints `["active",0,["~DEFAULT_BRANCH"],[true,true,true,true,true],true]` three times (a repository with no such ruleset fails the command)
- [ ] `for r in ChainArgos/.github tailrocks/.github; do for p in .github/CODEOWNERS CODEOWNERS docs/CODEOWNERS; do gh api -H "Accept: application/vnd.github.raw" repos/$r/contents/$p >/dev/null 2>&1 && echo "$r $p"; done; done` prints exactly the two lines `ChainArgos/.github .github/CODEOWNERS` and `tailrocks/.github .github/CODEOWNERS` (the one file that GitHub reads exists at the first location; the other two do not exist)
- [ ] `for r in ChainArgos/.github tailrocks/.github; do gh api -H "Accept: application/vnd.github.raw" repos/$r/contents/.github/CODEOWNERS | grep -cE '^(/\.github/CODEOWNERS|/CODEOWNERS|/docs/CODEOWNERS|/\.github/workflows/\*\*|/taskrock\.toml) @<owner login>$'; done` prints `5` twice (the file names you for each of the three possible `CODEOWNERS` paths, for every workflow file and for the config)
- [ ] `gh api -H "Accept: application/vnd.github.raw" repos/ChainArgos/taskrock-gate/contents/.github/CODEOWNERS | grep -cx '\* @<owner login>'` prints `1`, and `gh api repos/ChainArgos/taskrock-gate/collaborators --jq '[.[] | select(.permissions.push)] | length'` prints `1` (you are the only account with write access)
- [ ] `for r in ChainArgos/.github tailrocks/.github ChainArgos/taskrock-gate; do n=$(gh api "repos/$r/git/trees/HEAD?recursive=1" --jq '[.tree[].path | select(test("^\\.github/workflows/"))] | length'); c=$(gh api -H "Accept: application/vnd.github.raw" repos/$r/contents/.github/CODEOWNERS | grep -cE '^(/\.github/workflows/\*\*|\*) @<owner login>$'); echo "$r $n $c"; test "$c" -eq 1 || exit 1; done` exits 0 (every repository has a line that names you for its workflow files, whatever their number)
- [ ] `gh api repos/ChainArgos/taskrock-gate --jq '[.id == <id of step 1>, .private]' | tr -d ' '` prints `[true,true]`
- [ ] `for r in ChainArgos/.github tailrocks/.github ChainArgos/taskrock-gate; do git -C <checkout of $r> log -1 --format=%an origin/main; done` prints the owner's name three times (the last commit of each default branch is yours: no agent wrote one in a window), and `for o in ChainArgos tailrocks; do gh api orgs/$o/installations --jq '[.installations[] | select(.suspended_at != null)] | length'; done` prints `0` twice (no App is left suspended)

## Capabilities

Declared in the plan and approved with this draft's digest. A builder session gets the service-account token of each vault under `credentials` and no other, and writes outside a pull request only through the protected workflow named in `external_writes`; the launcher reads this block from the approved commit, never from the issue text.

```toml
credentials = []
external_writes = []
grants = ["cred-github-app-chainargos:contents:write"]
denies = []
owner_login = false
admin_scope = false
risk = ["credentials"]
```
