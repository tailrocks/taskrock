+++
key = "O-CRED"
title = "Create the apply credential: a GitHub App for each organization and the protected Environment"
type = "Task"
parent = "E-REVIEW"
blocked_by = ["O-ORGCFG", "T-SPIKE-GATE"]
milestone = "v0.7.0"
agent = "Owner"
+++
## Outcome

The only credential that can create the roadmap's issues is a GitHub App installation token for each of the two organizations (`ChainArgos` and `tailrocks`). Each App has Issues write, Projects write, Metadata read and Contents read (the last only so that `apply` can read `.github/taskrock.toml`, the config that holds `require_receipt`; a run that cannot read it is refused, T-OWNERS), and nothing else. The Apps' private keys are secrets of one protected GitHub Environment, `taskrock-apply`, of the gate repository `ChainArgos/taskrock-gate`. A job gets them only after you approve the deployment on GitHub, and only for a run of the workflow file on `main`. No agent environment, no 1Password item and no personal token holds a write credential. What the agents hold is, from `Owner access grant gate` of the ChainArgos plan: an App of each organization with Issues read only (it cannot create an issue in any roadmap repository), and one App that can start a workflow of the gate repository and of the two `.github` repositories and can do nothing else.

## Question

Please create the three Apps and the Environment. Only an organization owner can create an App, install it and add an Environment reviewer. The agent does everything else.

1. In each organization (`ChainArgos`, `tailrocks`) create a GitHub App named `taskrock-apply-chainargos` and `taskrock-apply-tailrocks`, "Only on this account", with no webhook and exactly these permissions: repository `Issues`: Read and write; repository `Metadata`: Read-only; repository `Contents`: Read-only; organization `Projects`: Read and write. Install each App on its organization, on selected repositories only: the repositories that the roadmap writes to and the `.github` repository of that organization (the agent prints the list with `taskrock check <draft> --json | jq -r '.plan.summary.owners[] | .owner as $o | .repos[] | "\($o)/\(.repo)"'`). Generate one private key for each App.
2. In `ChainArgos` create a GitHub App named `taskrock-gate-read` with no webhook and exactly the permissions repository `Contents`: Read-only and `Metadata`: Read-only, installed on the one repository `ChainArgos/platform`. Generate one private key. In `ChainArgos/taskrock-gate`, Settings, Secrets and variables, Actions, add the two repository secrets `GATE_READ_APP_ID` and `GATE_READ_APP_KEY`. They are read by the `plan` job only, which has no Environment: the key can read the planning branch and nothing else, and no run of any file but the one on `main` can reach it, because the agents' Apps have no `workflows` permission and so cannot put another workflow file in the repository.
3. In `ChainArgos/taskrock-gate`, Settings, Environments: create `taskrock-apply`. Required reviewers: you. Turn on "Prevent self-review". Turn off "Allow administrators to bypass configured protection rules". Deployment branches and tags: "Selected branches and tags", with the one rule `main` (not "Protected branches only": the agent can get a ref covered by a ruleset pattern, and a ruleset is not the same as a protected branch). Add four secrets to it: `APP_ID_CHAINARGOS`, `APP_KEY_CHAINARGOS`, `APP_ID_TAILROCKS`, `APP_KEY_TAILROCKS` (the key file's text). Delete the downloaded key files and empty the clipboard.
4. Install the agents' App `cred-github-app-chainargos` on `ChainArgos/taskrock-gate` too, now that its ruleset `protect-apply-gate` is active (the Apps are installed on selected repositories, never on "All repositories": a repository that an App can write to and that has no active ruleset yet is a window in which an agent could push to `main`; review round 6c, N2; the same holds for both `.github` repositories and `tailrocks/taskrock`, which get the App only after their rulesets are active). With Contents and Pull requests write it lets the agent open the pull request that writes `pin.json` and nothing else: the ruleset of `Protect the organization config and the apply gate` needs your approval for it, and the App cannot write a workflow file.

## Why it matters

A check inside a tool that the agent runs, such as `--marks` or the signed receipt, protects against a mistake. An agent that holds a write credential can run `taskrock apply` without the check, with another config or from another build. What the agent cannot do is use a credential it does not have. The first apply creates hundreds of issues in two organizations and cannot be undone. Here the credential exists only inside a workflow run that waits for your approval on GitHub, after the run summary shows the commit, the full plan digest and the SHA-256 of the binary. A personal token that lasts 90 days, readable by any process of the machine that runs the tool, is what this task replaces. The gate repository holds one workflow and two secrets and no code of an agent's pull request runs in it: the planning repository `ChainArgos/platform` has its own workflows with repository secrets that a pull request run reads (round 6, F16), so the apply workflow does not live there. The Environment releases its secrets to `main` only: with "Protected branches only" an agent branch that a ruleset covers, or every branch when GitHub treats a repository with no classic protection as unprotected, would deploy (round 6, F2).

## Recommended answer

Do the four items in that order. Name the Apps as above so that nobody mistakes them for the agent's own. Rotate the three keys after the roadmap's apply: the repository and the Environment hold them only for that.

## Done when

- [ ] `gh api repos/ChainArgos/taskrock-gate/environments/taskrock-apply --jq '[([.protection_rules[] | select(.type == "required_reviewers") | [.reviewers[].reviewer.login]] | add), ([.protection_rules[] | select(.type == "required_reviewers") | .prevent_self_review] | any), .can_admins_bypass, .deployment_branch_policy.protected_branches, .deployment_branch_policy.custom_branch_policies] | @json'` prints `[["<owner login>"],true,false,false,true]` (the Environment exists, you are its only reviewer and cannot be bypassed, and branch rules are custom)
- [ ] `gh api repos/ChainArgos/taskrock-gate/environments/taskrock-apply/deployment-branch-policies --jq '[.branch_policies[] | [.name, .type]]' | tr -d ' \n'` prints `[["main","branch"]]` (only `main` reaches the secrets)
- [ ] `gh api repos/ChainArgos/taskrock-gate/environments/taskrock-apply/secrets --jq '[.secrets[].name] | sort | join(",")'` prints `APP_ID_CHAINARGOS,APP_ID_TAILROCKS,APP_KEY_CHAINARGOS,APP_KEY_TAILROCKS`, and `gh api repos/ChainArgos/taskrock-gate/actions/secrets --jq '[.secrets[].name] | sort | join(",")'` prints `GATE_READ_APP_ID,GATE_READ_APP_KEY` (no other secret, no organization secret shared with the repository: `gh api repos/ChainArgos/taskrock-gate/actions/organization-secrets --jq .total_count` prints `0`)
- [ ] `for o in ChainArgos tailrocks; do gh api orgs/$o/installations --jq '[.installations[] | select(.app_slug | startswith("taskrock-apply")) | .permissions == {"contents": "read", "issues": "write", "metadata": "read", "organization_projects": "write"}] | (length == 1 and all)'; done` prints `true` twice (one App in each organization, with exactly the four permissions), and `gh api orgs/ChainArgos/installations --jq '[.installations[] | select(.app_slug == "taskrock-gate-read") | .permissions == {"contents": "read", "metadata": "read"}] | (length == 1 and all)'` prints `true`
- [ ] `ID=$(gh api orgs/ChainArgos/installations --jq '.installations[] | select(.app_slug == "taskrock-gate-read") | .id'); gh api "user/installations/$ID/repositories" --jq '[.repositories[].full_name] | join(",")'` prints `ChainArgos/platform` (the read App sees the planning repository and nothing else)
- [ ] In the agent's shell: `env | grep -c '^GH_TOKEN=\|^GITHUB_TOKEN='` prints `0`, and no login of yours is on the agent host (review round 6c, A1; an environment variable is not the only place a login can sit): `env -u GH_CONFIG_DIR gh auth status 2>&1 | grep -c 'not logged in'` prints `1`, `grep -c oauth_token ~/.config/gh/hosts.yml 2>/dev/null` prints `0`, `security find-generic-password -s gh:github.com >/dev/null 2>&1; echo $?` prints `44` on macOS (`secret-tool lookup service gh:github.com >/dev/null 2>&1; echo $?` prints `1` on Linux), and `for o in ChainArgos tailrocks; do gh api orgs/$o/installations --jq '[.installations[] | select(.app_slug == "<slug of the agents App>") | .repository_selection] | unique'; done` prints `["selected"]` twice; and for each of `cred-github-app-chainargos` and `cred-github-app-tailrocks` an installation token minted from the item has `.permissions.issues` equal to `read` (`curl -s -X POST -H "Authorization: Bearer $JWT" https://api.github.com/app/installations/$ID/access_tokens | jq -r .permissions.issues` prints `read` twice, so no agent can create an issue in a roadmap repository before the first apply completes)
- [ ] `ID=$(gh api orgs/ChainArgos/installations --jq '.installations[] | select(.app_slug == "<slug of the App of cred-github-app-chainargos>") | .id'); gh api "user/installations/$ID/repositories" --paginate --jq '[.repositories[].name] | index("taskrock-gate") != null'` prints `true` (the agents' App of the organization is installed on the gate repository, so the agent can open the pull request of `pin.json`)

## Capabilities

Declared in the plan and approved with this draft's digest. A builder session gets the service-account token of each vault under `credentials` and no other, and writes outside a pull request only through the protected workflow named in `external_writes`; the launcher reads this block from the approved commit, never from the issue text.

```toml
credentials = []
external_writes = []
grants = ["cred-github-app-chainargos:pull_requests:write", "taskrock-apply-chainargos:issues:write", "taskrock-apply-chainargos:projects:write"]
denies = []
owner_login = false
admin_scope = true
risk = ["credentials"]
```
