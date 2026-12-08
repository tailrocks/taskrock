+++
key = "T-RECEIPT2"
title = "`Confirm and create`: sign the receipt in the review app"
type = "Task"
parent = "E-REVIEW"
blocked_by = ["T-RECEIPT", "T-RV11"]
milestone = "v0.7.0"
agent = "tailrocks-frontend-engineer"
runtime = "claude"
model = "claude-sonnet-5-5"
effort = "high"
review_agent = "tailrocks-security-reviewer"
review_runtime = "codex"
review_model = "gpt-6.2-sol"
review_effort = "high"
+++
## Outcome

The review app has the last step `Confirm and create`. It writes `<draft>/.review/receipt.json`, signed with an SSH key that lives in 1Password, in the form that `taskrock apply --marks` verifies (task `apply --marks verifies a signed receipt`). The receipt is a mistake guard: it records that the owner used the button on this plan digest, and it stops a stale approval or a click made on another plan. It is not the control. The control is the owner's approval of the workflow run on GitHub, after the run summary shows the same eight characters of the digest. The page says so in these words.

## Decisions already made

- The receipt, its keys and the signed bytes are those of `apply --marks verifies a signed receipt`. Signing uses OpenSSH: `ssh-keygen -Y sign -f <public key file> -n taskrock-apply` with the bytes on standard input. With the 1Password SSH agent as `SSH_AUTH_SOCK`, the agent holds the private key and shows its approval prompt for the use; that prompt names the key and the application that asks, not the plan, so the page names the plan before the click. The app calls no crypto code of its own.
- Review app, `src/server/receipt.ts`: `export interface Signer { sign(message: Uint8Array, signal: AbortSignal): Promise<{ signature: string; signer: string }> }`, `export class SshSigner implements Signer { constructor(publicKeyFile: string) }` (spawns `ssh-keygen -Y sign`, kills it on abort) and `export function buildReceipt(snapshot: Ready, signedAt: Date): Receipt` (`signed_at` in whole seconds, `Z`). The key file is `--signing-key <file>` of `taskrock-review`, else the environment variable `TASKROCK_SIGNING_KEY`; without either, the button is disabled with the sentence `No signing key: start taskrock-review with --signing-key <public key file>`. `POST /api/receipt` (same Origin and JSON rules as every write) takes the body `{"seen": "<plan.digest the page showed>"}`, signs only that digest, and answers 409 `the draft changed since you looked` when it is not the current `plan.digest`; it checks the preconditions on the current snapshot: no error finding, `complete` true, the plan approved at `plan.hash`, every issue approved at its current hash, no open ask; else 409 with the list. It builds the receipt, signs it, re-reads the snapshot version and answers 409 when it changed during the signing (the receipt is discarded), else writes `receipt.json` atomically and answers 200. The request is aborted when the browser leaves; the pending state names 1Password and its approval prompt; a refusal in the prompt is a visible error with Retry.
- Review page (`src/app/receipt-ui.ts`): the button `Confirm and create` appears in the readiness panel only when every precondition holds; its text names the scope from the summary (`Confirm and create <n> issues in <r> repositories`, with the counts of `plan.summary`, never typed numbers) and the first 8 characters of `plan.digest` after `sha256:` as a label, with a `Copy digest` button that copies the whole 64 characters, and says how many approvals were made in this app and when the last one was (the count and the latest `updated` of the marks with status `approved`), so that a page that was filled in by something other than the owner shows. The page says: `Your approvals are recorded in this browser's review store only. The approval of the run on GitHub is the human act.` The same digest, in full, is printed by `apply` before it writes, by `dispatch.ts` before it starts the workflow, and in the summary of the workflow run. The text says that edits to issues that already exist are not applied: `apply` creates issues and links them, it never updates one. After the receipt exists the panel shows the step `Start the apply workflow` of the readiness panel (task `The review page: one progress model, parts with named scope, and a readiness panel`) with its `gh workflow run taskrock-apply.yml ... -f plan=<plan id> -f digest=<64 characters> -f max_create=<n>` line (the same line, built from the summary; `<n>` is the budget of the task `apply --max-create` for the number of writes the plan needs), and no `taskrock apply` command. A receipt whose digest is not the current digest shows `The receipt is out of date: confirm again` and the line is hidden.
- Tests (TypeScript, `test/receipt.test.ts`, a `Signer` that signs with an ephemeral key file made by `ssh-keygen -t ed25519 -N ""`): `digest_mismatch_is_409` (a body whose `seen` is not the current digest: 409 and nothing signed, even when every precondition holds); `the_page_shows_the_first_8_characters_and_the_approval_count`; `the_copy_button_holds_the_whole_digest` (the clipboard text of `Copy digest` is the 64 characters of `plan.digest` after `sha256:`, and the workflow line holds the same 64); `each_precondition_refuses_with_409` (one stale issue, one open ask, one error finding, the plan not approved); `a_snapshot_change_during_signing_discards_the_receipt`; `receipt_json_is_written_atomically_and_verifies` (with `ssh-keygen -Y verify`); `the_pending_state_aborts_the_child_when_the_request_is_aborted`; `the_page_says_the_approval_on_github_is_the_human_act`. In `test/receipt-cli.test.ts`: `the_rust_dry_run_reads_the_receipt_the_server_wrote` (starts the server on a fixture draft with the ephemeral key, calls the route, then runs the real binary `taskrock apply <draft> --dry-run --marks <marks file> --config <owner>=<file>` and expects the line `receipt: ok`).
- Docs: `README.md` of the package (the signing step, `mistake guard`, and that the approval on GitHub is the control), `docs/structure.md` of the repository (child `receipt` of `packages/taskrock-review`) and `CHANGELOG.md` heading `## 0.7.0`.

## Steps

1. Write the failing TypeScript tests.
2. Write `src/server/receipt.ts`, the route and `src/app/receipt-ui.ts`.
3. Edit the README of the package and `CHANGELOG.md`.
4. Run the Done when commands, and list in the pull request each mutation and the test it turned red: sign a digest other than the one the page showed; write the receipt after a snapshot change; leave the child running after an abort.

## Done when

- [ ] `cd packages/taskrock-review && bun test test/receipt.test.ts` exits 0 and its summary has `8 pass` and `0 fail`
- [ ] `cd packages/taskrock-review && bun test test/receipt-cli.test.ts` exits 0 and its summary has `1 pass` and `0 fail` (the real binary reads the receipt the server wrote)
- [ ] `git grep -c 'mistake guard' -- packages/taskrock-review/README.md` prints a number above 0, and `git grep -c 'approval on GitHub' -- packages/taskrock-review/README.md` prints a number above 0
- [ ] `git grep -c 'o[p] run' -- packages/taskrock-review` exits 1 with no output (no text of the app sends the owner to a 1Password credential prompt)
- [ ] `cd packages/taskrock-review && bun run check` exits 0
- [ ] `mise run check` exits 0

## Out of scope

- The Rust side: the `[apply]` table, `receipt.rs`, the refusals (task `apply --marks verifies a signed receipt`).
- Creating the key in 1Password and registering its public key (the owner task `Create the apply signing key in 1Password`).
- A nonce or a typed digest in the browser: an approval made in a browser proves no human act to a same-user agent, and the workflow gate is what does.
- A signature for a dry run, for the taskrock plan or for an organization that does not set `require_receipt`.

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
