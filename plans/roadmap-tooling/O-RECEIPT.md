+++
key = "O-RECEIPT"
title = "Create the apply signing key in 1Password and register its public key"
type = "Task"
parent = "E-REVIEW"
blocked_by = ["T-RECEIPT", "O-ORGCFG"]
milestone = "v0.7.0"
agent = "Owner"
+++
## Outcome

A 1Password SSH key `taskrock-apply` exists, 1Password asks for your approval on every request that uses it, and its public key is in the `[apply]` table of the config of both organizations (`ChainArgos` and `tailrocks`), with `require_receipt = true` in each. The first pass of the apply workflow writes to `tailrocks`, and a receipt that is required by any owner of the draft is required by every pass, so a `tailrocks` that left it off would let the first pass create issues with no receipt (round 6, F10). The receipt is a mistake guard: it records that you used `Confirm and create` on one plan digest and stops a stale approval or a click made on another plan. It is not the control. The control is your approval of the workflow run on GitHub (`Create the apply credential`). The first ChainArgos apply uses the tagged 0.7.0 release binary of `taskrock`, which is the binary that checks this receipt; the 0.6.0 binary does not.

## Question

Please create the key and approve the config change. Only you can unlock a key with your fingerprint or face, and only you can approve a change of an organization config. The agent does everything else.

1. In 1Password create an SSH key named `taskrock-apply` (type Ed25519). Turn on the 1Password SSH agent in its settings and set it to ask for approval on every request (do not choose "remember until 1Password locks").
2. Copy the public key (it is not secret) and give it to the agent, for example in the conversation. The agent saves it as the file `~/.config/taskrock/apply.pub`, with no private key anywhere on disk.
3. The agent opens a pull request in each of `ChainArgos/.github` and `tailrocks/.github` that adds to `taskrock.toml` the table `[apply]` with `signers = ["<public key line>"]` and `require_receipt = true`. The ruleset of `Protect the organization config and the apply gate` requires your approval, dismisses it when a new commit is pushed and an App of the agent wrote the change, so read the final diff, approve it and merge it.
4. When the agent runs the last step of the plan, the review app shows `Confirm and create` and 1Password shows its prompt. The prompt names the key and the application that asks, not the plan. Read the plan on the page first: the counts and the digest (the page shows its first 8 characters and copies the whole value). Approve the prompt only when they are what you reviewed.

## Why it matters

The gate that refuses a stale approval stops an honest mistake. It does not stop an agent that writes the marks file, because the file is next to the draft, and a check inside a tool that the agent runs is a mistake guard too. A signature made with your approval is a second record that you saw this plan. The control that keeps the agent from applying without you is your approval of the workflow run on GitHub. The receipt is only as strong as the 1Password setting you choose in step 1: with "remember until 1Password locks", any process that can reach the agent socket signs without a prompt. It is also only as strong as the file that holds its rules: `taskrock.toml` is protected by the ruleset and `CODEOWNERS` of `Protect the organization config`.

## Recommended answer

Do the four items in that order. Use one key for all organizations. Set `require_receipt = true` in both organizations.

## Done when

- [ ] `for o in ChainArgos tailrocks; do gh api -H "Accept: application/vnd.github.raw" repos/$o/.github/contents/taskrock.toml | grep -c 'require_receipt = true'; done` prints `1` twice
- [ ] `for o in ChainArgos tailrocks; do gh api -H "Accept: application/vnd.github.raw" repos/$o/.github/contents/taskrock.toml > "$TMPDIR/$o.toml" && taskrock check "$TMPDIR/$o.toml" || exit 1; done` exits 0
- [ ] `test -s ~/.config/taskrock/apply.pub && ! grep -q 'PRIVATE KEY' ~/.config/taskrock/apply.pub` exits 0 (the public key is saved and no private key is on disk)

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
