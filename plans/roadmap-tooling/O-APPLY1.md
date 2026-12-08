+++
key = "O-APPLY1"
title = "Approve and run the first ChainArgos apply with the tagged 0.7.0 release"
type = "Task"
parent = "E-MIGRATE"
blocked_by = ["T-MIGOPEN", "T-SKILL", "T-REL70", "O-TAG70", "O-RECEIPT", "O-CRED"]
milestone = "v0.7.0"
agent = "Owner"
+++
## Outcome

The converted ChainArgos draft is applied: its issues exist in the two organizations, created by the tagged 0.7.0 release of `taskrock` (never a build from `main` or from a branch), with your biometric releasing the credential and the signed receipt for the exact plan you reviewed.

## Question

Please be at the machine for about an hour and unlock the prompts when they name what you expect. Only you can release the credential, and only you can decide the plan is the one you approved. The agent does everything else with the skill `taskrock-plan`, step 8.

1. In the review app, read the page `Ready to apply`: the summary names the owners, the repositories and the issue count you expect; the first 8 characters of the plan digest are printed on `Confirm and create`.
2. Use `Confirm and create` and unlock the 1Password prompt for the key `taskrock-apply`.
3. The agent runs `bun <skill folder>/scripts/apply.ts <draft folder> --marks ... --max-create <n> --allow-owner <owner>...`. It prints the same 8 characters of the digest and then 1Password asks for the credential `taskrock-apply`. Unlock only when the 8 characters match.
4. When the run stops with exit code 10 (a budget or a GitHub rate limit), the agent runs the same command again after the time it printed; each run asks again. It converges and never creates an issue twice.

## Why it matters

This is the one irreversible step of the roadmap, and the first thing that writes to two organizations. The credential, not a check in a tool the agent runs, decides whether it happens. The release binary is the one you approved in `Approve the release v0.7.0`; a binary built by an agent is not.

## Recommended answer

Go ahead when the summary matches what you reviewed, the digest prefix matches in both prompts, and `taskrock --version` prints `taskrock 0.7.` followed by a patch number.

## Done when

- [ ] `taskrock --version | grep -c '^taskrock 0\.7\.'` prints `1`
- [ ] `jq -e '.state == "done" and .done == .total and .failed == 0' <draft folder>/.review/applied.json` exits 0
- [ ] `test "$(jq -r .digest <draft folder>/.review/applied.json)" = "$(taskrock check <draft folder> --json | jq -r .plan.digest)"` exits 0 (the draft that was applied is the draft that was reviewed)
