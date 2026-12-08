+++
key = "O-CRED"
title = "Create the apply credential: a GitHub App for each organization and the protected Environment"
type = "Task"
parent = "E-REVIEW"
milestone = "v0.7.0"
agent = "Owner"
+++
## Outcome

The only credential that can create the roadmap's issues is a GitHub App installation token for each of the two organizations (`ChainArgos` and `tailrocks`). Each App has Issues write, Projects write and Metadata read, and nothing else. The Apps' private keys are secrets of one protected GitHub Environment, `taskrock-apply`, of the planning repository `ChainArgos/platform`. A job gets them only after you approve the deployment on GitHub. No agent environment, no 1Password item and no personal token holds a write credential. The login that agents use can read both organizations, can push the planning branch and start the workflow, and cannot create an issue in any roadmap repository.

## Question

Please create the two Apps and the Environment. Only an organization owner can create an App, install it and add an Environment reviewer. The agent does everything else.

1. In each organization (`ChainArgos`, `tailrocks`) create a GitHub App named `taskrock-apply-chainargos` and `taskrock-apply-tailrocks`, "Only on this account", with no webhook and exactly these permissions: repository `Issues`: Read and write; repository `Metadata`: Read-only; organization `Projects`: Read and write. Install each App on its organization, on selected repositories only: the repositories that the roadmap writes to (the agent prints the list with `taskrock check <draft> --json | jq -r '.plan.summary.owners[] | .owner as $o | .repos[] | "\($o)/\(.repo)"'`). Generate one private key for each App.
2. In `ChainArgos/platform`, Settings, Environments: create `taskrock-apply`. Required reviewers: you. Turn off "Allow administrators to bypass configured protection rules". Deployment branches: "Protected branches only". Add four secrets to it: `APP_ID_CHAINARGOS`, `APP_KEY_CHAINARGOS`, `APP_ID_TAILROCKS`, `APP_KEY_TAILROCKS` (the key file's text). Delete the downloaded key files and empty the clipboard.
3. Give the agent a login that is not an owner: a user in a team with Read on the roadmap repositories of both organizations and Write on `ChainArgos/platform` only (Write there lets it push the planning branch and start the workflow; it cannot change the workflow, which `Protect the organization config` locks). Put its token in the agent's `gh auth login --with-token`. Leave `GH_TOKEN` and `GITHUB_TOKEN` unset in every agent environment.

## Why it matters

A check inside a tool that the agent runs, such as `--marks` or the signed receipt, protects against a mistake. An agent that holds a write credential can run `taskrock apply` without the check, with another config or from another build. What the agent cannot do is use a credential it does not have. The first apply creates hundreds of issues in two organizations and cannot be undone. Here the credential exists only inside a workflow run that waits for your approval on GitHub, after the run summary shows the commit, the plan digest and the SHA-256 of the binary. A personal token that lasts 90 days, readable by any process of the machine that runs the tool, is what this task replaces. It also stops a run that an agent starts from a branch other than `main`: the Environment releases its secrets only to protected branches.

## Recommended answer

Do the three items in that order. Name the two Apps as above so that nobody mistakes them for the agent's login. Rotate the two keys after the roadmap's apply: the Environment holds them only for that.

## Done when

- [ ] `gh api repos/ChainArgos/platform/environments/taskrock-apply --jq '[(.protection_rules[] | select(.type == "required_reviewers") | [.reviewers[].reviewer.login]), .deployment_branch_policy.protected_branches, .can_admins_bypass] | @json'` prints `[["<owner login>"],true,false]` (the Environment exists, you are its only reviewer, only protected branches reach it, administrators cannot bypass it)
- [ ] `gh api repos/ChainArgos/platform/environments/taskrock-apply/secrets --jq '[.secrets[].name] | sort | join(",")'` prints `APP_ID_CHAINARGOS,APP_ID_TAILROCKS,APP_KEY_CHAINARGOS,APP_KEY_TAILROCKS`
- [ ] `for o in ChainArgos tailrocks; do gh api orgs/$o/installations --jq '[.installations[] | select(.app_slug | startswith("taskrock-apply")) | .permissions == {"issues": "write", "metadata": "read", "organization_projects": "write"}] | (length == 1 and all)'; done` prints `true` twice (one App in each organization, with exactly the three permissions)
- [ ] In the agent's shell: `env | grep -c '^GH_TOKEN=\|^GITHUB_TOKEN='` prints `0`, and `gh api repos/ChainArgos/platform --jq .permissions.push` prints `true`
- [ ] In the agent's shell: `for r in ChainArgos/identity-service tailrocks/taskrock; do gh api repos/$r --jq '.permissions | (.push or .triage or .maintain or .admin)'; done` prints `false` twice (the login cannot create an issue in a roadmap repository)
