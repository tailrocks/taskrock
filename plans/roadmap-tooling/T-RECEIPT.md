+++
key = "T-RECEIPT"
title = "`Confirm and create`: a signed receipt that `apply --marks` verifies"
type = "Task"
parent = "E-REVIEW"
blocked_by = ["T-MARKS", "T-OWNERS", "T-RV11"]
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

The review app has the last step `Confirm and create`. It writes `<draft>/.review/receipt.json`: the plan digest, the issue count and the apply summary, signed with an SSH key that lives in 1Password and needs the owner's biometric for every use. `taskrock apply --marks <file>` verifies the receipt and refuses a non-dry run whose organization config says `require_receipt = true` and whose receipt is missing, forged, for another plan or for another digest. The agent that writes the draft and the marks cannot make the receipt.

## Decisions already made

- Scope of the control (owner decision of 2026-12-08): the gate is advisory for dry runs and for the taskrock plan itself; a signed receipt is required before the first ChainArgos apply, through the config of that organization. The control is a secret that only the owner can release: the private key never leaves 1Password.
- The receipt, schema 1, canonical compact JSON with the keys in this order: `schema` (1), `plan` (the plan id), `digest` (the `plan.digest` of `check --json`), `issues` (the number of issues), `summary` (the `plan.summary.owners` array of `check --json`), `signed_at` (UTC, ISO 8601), `namespace` (`taskrock-apply`), `signer` (the key fingerprint `SHA256:...`) and, outside the signed bytes, `signature` (the armored SSH signature). The signed bytes are the compact JSON of every key except `signature`.
- Signing uses OpenSSH, so no crypto code is written: `ssh-keygen -Y sign -f <public key file> -n taskrock-apply` with the bytes on standard input. With the 1Password SSH agent as `SSH_AUTH_SOCK`, the agent holds the private key and shows its approval prompt (biometric) for the use. Verification: `ssh-keygen -Y verify -f <allowed signers file> -I taskrock-owner -n taskrock-apply -s <signature file>` with the bytes on standard input.
- Organization config (`crates/taskrock/src/config/`): a new optional table `[apply]` with `signers` (an array of public key lines such as `ssh-ed25519 AAAA...`, at least one when `require_receipt` is true) and `require_receipt` (bool, default false). `config::check` validates it offline (each line has a known key type and a base64 body); `taskrock setup` ignores it. `docs/setup.md` documents it next to the other tables, and `crates/taskrock/fixtures/config-receipt.toml` is a config with it.
- Rust, `crates/taskrock/src/apply/receipt.rs` (declared as `mod receipt;`): `struct Receipt` (serde, `deny_unknown_fields`), `pub(super) fn read(marks_file: &Path) -> Result<Option<Receipt>, Error>` (the file `receipt.json` in the folder of the marks file), `pub(super) fn verify(receipt: &Receipt, signers: &[String], draft: &Draft) -> Result<(), Error>` and `pub(super) fn require(configs: &ConfigSet, draft: &Draft, receipt: Option<&Receipt>, dry_run: bool) -> Result<(), Error>`. `verify` writes the allowed signers file and the signature file into a `Scratch`-style temporary folder, runs `ssh-keygen -Y verify`, removes the folder, and checks `plan`, `digest` (equal to `draft::json::plan_digest(draft)`), `issues` and `summary` (equal to `draft::summary::summarize(draft)`). `require` runs after the owner configs are read and before the existing issues are listed: when any owner the draft writes to has `require_receipt` and the run is not a dry run, a missing or invalid receipt is `Error::Refused("the plan of <owner> needs a signed receipt: open the review app and use Confirm and create")` or `Error::Refused("the receipt is not valid: <reason>")` (exit 3). In a dry run it prints `receipt: ok`, `receipt: missing` or `receipt: invalid (<reason>)` and goes on. When `ssh-keygen` cannot be run the refusal says so.
- Review app, `src/server/receipt.ts`: `export interface Signer { sign(message: Uint8Array, signal: AbortSignal): Promise<{ signature: string; signer: string }> }`, `export class SshSigner implements Signer { constructor(publicKeyFile: string) }` (spawns `ssh-keygen -Y sign`, kills it on abort) and `export function buildReceipt(snapshot: Ready, signedAt: Date): Receipt`. The key file is `--signing-key <file>` of `taskrock-review`, else the environment variable `TASKROCK_SIGNING_KEY`; without either, the button is disabled with the sentence `No signing key: start taskrock-review with --signing-key <public key file>`. `POST /api/receipt` (same Origin and JSON rules as every write) checks the preconditions on the current snapshot: no error finding, `complete` true, the plan approved at `plan.hash`, every issue approved at its current hash, no open ask; else 409 with the list. It builds the receipt, signs it, re-reads the snapshot version and answers 409 when it changed during the signing (the receipt is discarded), else writes `receipt.json` atomically and answers 200. The request is aborted when the browser leaves; the pending state names 1Password and the biometric prompt; a refusal in the prompt is a visible error with Retry.
- Review page (`src/app/receipt-ui.ts`): the button `Confirm and create` appears in the readiness panel only when every precondition holds; its text names the scope (`Confirm and create 1,019 issues in 3 repositories`). After the receipt exists the panel shows the exact `taskrock apply <draft> --marks <marks file> --max-create 450 --allow-owner <owner>...` command, built from the summary. A receipt whose digest is not the current digest shows `The receipt is out of date: confirm again` and the command is hidden.
- Tests (Rust, `crates/taskrock/tests/apply_receipt.rs`; the tests generate an ephemeral key with `ssh-keygen -t ed25519 -N "" -f <scratch>/key` and sign with `ssh-keygen -Y sign -f <scratch>/key`, and fail, not skip, when `ssh-keygen` is missing): `a_valid_receipt_passes`; `a_missing_receipt_is_refused_when_required`; `a_missing_receipt_is_advisory_in_a_dry_run`; `an_edited_digest_is_refused`; `an_edited_summary_is_refused`; `another_key_is_refused`; `a_receipt_for_another_plan_is_refused`; `an_issue_edit_after_signing_is_refused` (the digest no longer matches); `no_requirement_no_receipt_needed`; `require_receipt_with_no_signers_is_a_config_error`. Tests (TypeScript, `test/receipt.test.ts`, a `Signer` that signs with an ephemeral key file): the button's preconditions each refuse with 409 when broken (one stale issue, one open ask, one error finding, the plan not approved); a snapshot change during the signing discards the receipt; `receipt.json` is written atomically and verifies with `ssh-keygen -Y verify`; the pending state aborts the child when the request is aborted; a Rust-built `apply --dry-run --marks` run reads the receipt the server wrote and prints `receipt: ok` (the test runs the real binary).
- Docs: `docs/setup.md` (the `[apply]` table and the receipt), `README.md`, `docs/structure.md` (child `receipt`), `CHANGELOG.md` heading `## 0.7.0`, and the README of the package (the signing step). Name `apply::receipt::require` as the function that enforces the rule.

## Steps

1. Write the failing Rust tests, then the `[apply]` config table and its check.
2. Write `receipt.rs` and call `require` in `create_issues` as described.
3. Write the failing TypeScript tests.
4. Write `src/server/receipt.ts`, the route and `src/app/receipt-ui.ts`.
5. Edit the docs and `CHANGELOG.md`.
6. Run the Done when commands.
7. List in the pull request each mutation and the test it turned red: verify with any key; skip the digest check; require the receipt in a dry run; write the receipt after a snapshot change.

## Done when

- [ ] `cargo nextest run -p taskrock --locked -E 'binary(apply_receipt)'` exits 0 and its summary line has `10 tests run` and no `failed`
- [ ] `cd packages/taskrock-review && bun test test/receipt.test.ts` exits 0 and its summary has no `fail`
- [ ] `cargo run --locked --quiet -p taskrock -- check crates/taskrock/fixtures/config-receipt.toml` exits 0
- [ ] `cd packages/taskrock-review && bun run check` exits 0
- [ ] `mise run check` exits 0

## Out of scope

- Creating the key in 1Password and registering its public key in an organization config: the owner task `Create the apply signing key in 1Password`.
- A signature for a dry run, for the taskrock plan or for any apply whose organization does not set `require_receipt`.
- Marks stored outside `.review/`.
