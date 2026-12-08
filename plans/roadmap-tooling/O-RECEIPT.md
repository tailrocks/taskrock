+++
key = "O-RECEIPT"
title = "Create the apply signing key in 1Password and register its public key"
type = "Task"
parent = "E-REVIEW"
blocked_by = ["T-RECEIPT"]
milestone = "v0.7.0"
agent = "Owner"
+++
## Outcome

A 1Password SSH key `taskrock-apply` exists, 1Password asks for the owner's biometric on every use of it, and its public key is in the `[apply]` table of the config of the organization whose first apply needs a receipt, with `require_receipt = true`.

## Question

Please create the key and approve the config change. Only you can unlock a key with your fingerprint or face, and only you can merge a change of an organization config. The agent does everything else.

1. In 1Password create an SSH key named `taskrock-apply` (type Ed25519). Turn on the 1Password SSH agent in its settings and set the approval of the key to ask for every use (do not choose "remember").
2. Copy the public key (it is not secret) and give it to the agent, for example in the conversation. The agent saves it as the file `~/.config/taskrock/apply.pub`, with no private key anywhere on disk.
3. The agent opens a pull request in `<organization>/.github` that adds to `taskrock.toml` the table `[apply]` with `signers = ["<public key line>"]` and `require_receipt = true`. Read it and merge it.
4. When the agent runs the last step of the plan, the review app asks for `Confirm and create` and 1Password shows its prompt. Unlock with your biometric only when the app named the plan and the issue count you expect.

## Why it matters

The gate that refuses a stale approval stops an honest mistake. It does not stop an agent that writes the marks file, because the file is next to the draft. A signature that needs your biometric is a secret only you can release, so the first apply of a thousand issues needs your hand.

## Recommended answer

Do the four items in that order. Use one key for all organizations. Leave `require_receipt` off for `tailrocks`: its apply is advisory.

## Done when

- [ ] `gh api -H "Accept: application/vnd.github.raw" repos/<organization>/.github/contents/taskrock.toml | grep -c 'require_receipt = true'` prints `1`
- [ ] `taskrock check <a downloaded copy of that taskrock.toml>` exits 0
