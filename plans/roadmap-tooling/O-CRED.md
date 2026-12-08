+++
key = "O-CRED"
title = "Create the apply credential: the one token that can create issues, released only by your biometric"
type = "Task"
parent = "E-REVIEW"
milestone = "v0.7.0"
agent = "Owner"
+++
## Outcome

The GitHub token that can create issues in the two organizations that ChainArgos runs (`ChainArgos` and `tailrocks`) exists only in 1Password, behind your biometric. No agent environment has it. The login that agents use (`gh auth`) can read both organizations and cannot create an issue in either. So an agent can plan, check and dry-run, and cannot apply without you.

## Question

Please create the two GitHub logins below and put the write token in 1Password. Only you can create the accounts, accept their organization invitations and unlock 1Password with your fingerprint or face. The agent does everything else.

1. Create (or reuse) a GitHub user `<name>-taskrock-apply`. Invite it to `ChainArgos` and `tailrocks` with the lowest role that lets it create issues and add project items, on the repositories that the roadmap writes to and nowhere else (a team with Write on those repositories, and Write on the projects). Accept the invitations.
2. Sign in as that user once, create a classic personal access token with the scopes `repo` and `project` (a fine-grained token has one resource owner, so it cannot write to two organizations in one run), and store it in 1Password as an item named `taskrock-apply`, field `credential`, in a vault only you open. Delete the token from the clipboard and the browser.
3. Create (or reuse) a second user `<name>-taskrock-read`, invited to the same two organizations with Read on the same repositories, and put its token (`repo` scope: the account's role makes it read-only) in the login of the agent environments with `gh auth login --with-token`. Leave `GH_TOKEN` and `GITHUB_TOKEN` unset in every agent environment.
4. Tell the agent the vault name. The agent saves the reference `GH_TOKEN=op://<vault>/taskrock-apply/credential` (a reference, not a secret) in `~/.config/taskrock/apply.env`.

## Why it matters

A check inside a tool that the agent runs, such as `--marks` or the signed receipt, protects against a mistake; the agent that runs `taskrock apply` can run it without the check, with another config or from another build. What the agent cannot do is use a credential it does not have. This is the control. The first apply creates hundreds of issues in two organizations and cannot be undone: only your biometric should release the token that does it.

## Recommended answer

Do the four items in that order. Use a classic token with an expiry of 90 days and renew it before the next roadmap. Name the two accounts so that nobody mistakes the read login for the write one.

## Done when

- [ ] `op item get taskrock-apply --fields label=credential --reveal=false >/dev/null` exits 0 (the item exists; the value is not printed)
- [ ] `op run --env-file ~/.config/taskrock/apply.env -- sh -c 'gh api user/orgs --jq "[.[].login] | sort | join(\",\")"'` prints `ChainArgos,tailrocks` after the biometric prompt (the write token reaches exactly these two organizations)
- [ ] In the agent's shell: `env | grep -c '^GH_TOKEN=\|^GITHUB_TOKEN='` prints `0`, and `gh api repos/tailrocks/taskrock --jq .permissions.push` prints `false` (the login of the agent cannot write)
- [ ] `test "$(gh api user --jq .login)" != "$(op run --env-file ~/.config/taskrock/apply.env -- gh api user --jq .login)"` exits 0 (the agent's login and the apply login are two accounts)
