+++
key = "O-SCRATCH"
title = "Create two throwaway GitHub accounts for the gate spikes"
type = "Task"
parent = "E-REL53"
milestone = "v0.5.3"
agent = "Owner"
+++
## Outcome

Two GitHub user accounts exist that belong to no organization and own nothing but scratch repositories: `taskrock-scratch-owner` plays the owner and `taskrock-scratch-agent` plays an agent. The agent runtime holds one fine-grained token of each, in the vault `agent-github-scratch` (item `cred-github-scratch-owner` and item `cred-github-scratch-agent`). The two spike tasks `T-SPIKE-REL` and `T-SPIKE-GATE` use them to prove how GitHub behaves before any rule of this plan is relied on. No token reaches `ChainArgos` or `tailrocks`.

## Question

Please create the two accounts and the two tokens. GitHub allows an account only from a person at a browser, so an agent cannot do this, and an agent must not be given a token that can administer a real organization to do it.

1. Create the user `taskrock-scratch-owner` and the user `taskrock-scratch-agent` (any addresses you control). Do not add either to any organization and do not make either a collaborator of any real repository.
2. As `taskrock-scratch-owner` create a fine-grained token that expires in 30 days, with access to all repositories of that account and the repository permissions Administration, Contents, Environments, Secrets, Actions, Workflows, Pull requests and Metadata (read and write where offered). As `taskrock-scratch-agent` create a fine-grained token that expires in 30 days, with Contents and Pull requests (read and write) and Metadata (read) and no `Workflows`, no `Administration`, no `Environments` and no `Secrets` permission (it plays an agent App that has no `workflows` permission). The agent's token needs the scratch repositories of the first account: the agent creates them and invites `taskrock-scratch-agent` as a collaborator with Write.
3. Put the two tokens into 1Password as the items `cred-github-scratch-owner` and `cred-github-scratch-agent` of the vault `agent-github-scratch`, and give the agent runtime of the spike tasks that vault's service-account token (the ChainArgos plan's `Owner access grant gate` lists it).

## Why it matters

Several rules of this plan depend on GitHub behaviour that no document settles: what an Environment's branch rule does with a ruleset, whether an approval survives a new commit, what an attestation of a pull request run proves, which permission writes an Environment secret, what the OIDC claims of an Environment job are. Testing them needs a repository where the tester is an administrator, and the tester must not be an administrator of anything that matters. Two throwaway accounts give that, and a second account is needed because nobody can approve the pull request that they wrote.

## Recommended answer

Create both accounts with a 30-day token and delete the accounts when `Gate spike` and `Release path spike` are closed.

## Done when

- [ ] `T=$(op read "op://agent-github-scratch/cred-github-scratch-owner/credential") && GH_TOKEN="$T" gh api user --jq .login` prints `taskrock-scratch-owner`, and the same with `cred-github-scratch-agent` prints `taskrock-scratch-agent`
- [ ] `for i in cred-github-scratch-owner cred-github-scratch-agent; do T=$(op read "op://agent-github-scratch/$i/credential"); GH_TOKEN="$T" gh api user/orgs --jq length; done` prints `0` twice (neither account is in an organization)
- [ ] `T=$(op read "op://agent-github-scratch/cred-github-scratch-agent/credential"); GH_TOKEN="$T" gh api -i user 2>&1 | grep -i '^github-authentication-token-expiration' | head -1` prints a line whose date is at most 30 days from today (the token expires)

## Capabilities

Declared in the plan and approved with this draft's digest. A builder session gets the service-account token of each vault under `credentials` and no other, and writes outside a pull request only through the protected workflow named in `external_writes`; the launcher reads this block from the approved commit, never from the issue text.

```toml
credentials = []
external_writes = []
grants = []
denies = []
owner_login = false
admin_scope = false
risk = ["credentials"]
```
