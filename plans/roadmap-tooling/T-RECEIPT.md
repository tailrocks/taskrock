+++
key = "T-RECEIPT"
title = "`apply --marks` verifies a signed receipt: the `[apply]` config table and `receipt.rs`"
type = "Task"
parent = "E-REVIEW"
blocked_by = ["T-MARKS", "T-OWNERS", "T-OPTS"]
milestone = "v0.7.0"
agent = "tailrocks-systems-engineer"
runtime = "claude"
model = "claude-sonnet-5-5"
effort = "high"
review_agent = "tailrocks-security-reviewer"
review_runtime = "codex"
review_model = "gpt-6.2-sol"
review_effort = "high"
+++
## Outcome

`taskrock apply --marks <file>` verifies the file `receipt.json` that sits next to the marks file, and refuses a non-dry run whose organization config says `require_receipt = true` and whose receipt is missing, forged, for another plan or for another digest. The receipt is the plan digest, the issue count and the apply summary, signed with an SSH key. The agent that writes the draft and the marks cannot make the signature, and the receipt is a mistake guard (a stale approval, a wrong draft, a click made on another plan). It is not a control against an agent that runs `apply`: that agent chooses the command line. The control is the workflow gate of the Environment `taskrock-apply` (tasks `Create the apply credential` and `The apply workflow`), where the owner approves the run on GitHub. The receipt is only as strong as the 1Password setting "ask for every request": by default 1Password remembers an approval until it locks, and its prompt names the key and the application, not the plan. The review app side of the receipt is the next task, `Confirm and create`: the signer and the page.

## Decisions already made

- Scope (owner decisions of 2026-12-08 and of round 5): the gate is advisory for dry runs and for the taskrock plan itself. Before the first ChainArgos apply the control is the workflow gate. A signed receipt is required in addition, through the config of that organization, as a mistake guard and a record. The private key never leaves 1Password. Every sentence of this task and of its docs that sounds like protection says "mistake guard" and names the workflow gate as the control.
- The receipt, schema 1, canonical compact JSON with the keys in this order: `schema` (1), `plan` (the plan id), `digest` (the `plan.digest` of `check --json`), `issues` (the number of issues), `summary` (the `plan.summary.owners` array of `check --json`), `signed_at` (UTC, ISO 8601, whole seconds, `Z`), `namespace` (`taskrock-apply`), `signer` (the key fingerprint `SHA256:...`) and, outside the signed bytes, `signature` (the armored SSH signature). The signed bytes are the compact JSON of every key except `signature`. `digest` is the whole 64-hexadecimal-character value, compared for equality, never a prefix (round 6, F10).
- Verification uses OpenSSH, so no crypto code is written: `ssh-keygen -Y verify -f <allowed signers file> -I taskrock-owner -n taskrock-apply -s <signature file>` with the bytes on standard input. The signing side is the next task.
- Organization config (`crates/taskrock/src/config/`): a new optional table `[apply]` with `signers` (an array of public key lines such as `ssh-ed25519 AAAA...`, at least one when `require_receipt` is true) and `require_receipt` (bool, default false). `config::check` validates it offline (each line has a known key type and a base64 body); `taskrock setup` ignores it. The task `apply adopts only issues it can prove are its own` adds a third key, `adopt_authors`, to the same table. `docs/setup.md` documents the table next to the other tables, and `crates/taskrock/fixtures/config-receipt.toml` is a config with it (`crates/taskrock/fixtures/config-receipt-nosigners.toml` is the same with `require_receipt = true` and no `signers`).
- Where the requirement comes from. `require_receipt` and `signers` are read only from the remote config of each owner (`config::load::load(gh, owner)`, `.github/taskrock.toml` on GitHub), never from a `--config` file, because the caller chooses the file. For a non-dry run a `--config <owner>=<file>` whose `[apply]` table differs from the remote one (a table added where there is none, removed where there is one, or with other `signers` or another `require_receipt`) is `Error::Refused("<file> has another [apply] table than <owner>/.github: the receipt rules come from GitHub only")`. `taskrock config pull` copies the whole file, `[apply]` included, so a pulled file passes. The remote file is itself protected by the ruleset and `CODEOWNERS` of the task `Protect the organization config`.
- Rust, `crates/taskrock/src/apply/receipt.rs` (declared as `mod receipt;`): `struct Receipt` (serde, `deny_unknown_fields`), `pub(super) fn read(marks_file: &Path) -> Result<Option<Receipt>, Error>` (the file `receipt.json` in the folder of the marks file), `pub(super) fn verify(receipt: &Receipt, signers: &[String], draft: &Draft, findings: &[Finding]) -> Result<(), Error>` and `pub(super) fn require(configs: &ConfigSet, draft: &Draft, findings: &[Finding], receipt: Option<&Receipt>, dry_run: bool) -> Result<(), Error>`. `verify` writes the allowed signers file and the signature file into a temporary folder created with mode 0700 (`std::fs::DirBuilder` with `mode(0o700)`, files made with `OpenOptions::create_new(true)`), runs `ssh-keygen -Y verify` through an absolute path (the first existing of `/usr/bin/ssh-keygen`, `/opt/homebrew/bin/ssh-keygen` and `/usr/local/bin/ssh-keygen`; `PATH` is never searched, so a stub on the path cannot verify anything), removes the folder, and checks `plan`, `digest` (equal to `draft::approval::plan_digest(draft, findings)`, which is `None` when a structural finding exists: then the receipt is refused with `the draft has structural findings`), `issues` and `summary` (equal to `draft::summary::summarize(draft)`). `require` runs after the owner configs are read and before the existing issues are listed: when any owner of the draft (any owner of an issue that the draft holds, not only the owner of an `--only-owner` pass) has `require_receipt` and the run is not a dry run, a missing receipt is `Error::Refused("the plan of <owner> needs a signed receipt: open the review app and use Confirm and create")` and an invalid one `Error::Refused("the receipt is not valid: <reason>")` (exit 3). A non-dry `apply` without `--marks` is `Error::Refused("the plan of <owner> needs a signed receipt: run apply with --marks <file>")`. In a dry run it prints `receipt: ok`, `receipt: missing` or `receipt: invalid (<reason>)` and goes on. When `ssh-keygen` cannot be run the refusal says so.
- Tests (`crates/taskrock/tests/apply_receipt.rs`; the tests generate an ephemeral key with `ssh-keygen -t ed25519 -N "" -f <scratch>/key` and sign with `ssh-keygen -Y sign -f <scratch>/key`, and fail, not skip, when `ssh-keygen` is missing): `refuses_require_receipt_from_a_local_config` (a `--config` file with an `[apply]` table and the test key where the remote config has none: `Error::Refused`, no write); `config_apply_table_must_match_remote` (the remote has `require_receipt = true`; a local file with `false` or other `signers` is refused, and a copy of the remote file passes); `apply_without_marks_is_refused_when_receipt_required` (non-dry run, no `--marks`: `Error::Refused`, `FakeGh::calls()` holds no write); `ssh_keygen_is_not_taken_from_path` (a fake `ssh-keygen` that exits 0 first on `PATH`: a receipt signed with another key is still refused); `a_valid_receipt_passes`; `a_missing_receipt_is_refused_when_required`; `a_missing_receipt_is_advisory_in_a_dry_run`; `an_edited_digest_is_refused`; `an_edited_summary_is_refused`; `another_key_is_refused`; `a_receipt_for_another_plan_is_refused`; `an_issue_edit_after_signing_is_refused` (the digest no longer matches); `the_scratch_folder_is_private` (mode 0700 on unix while `verify` runs); `no_requirement_no_receipt_needed`; `an_only_owner_pass_needs_the_receipt_of_any_owner_of_the_draft` (the draft has issues of `ChainArgos` and `tailrocks`, only `ChainArgos` has `require_receipt = true`, the run is `--only-owner tailrocks` with no receipt: `Error::Refused`, no write; with a valid receipt it passes: round 6, F10, because the passes of the workflow run in the order `tailrocks`, `ChainArgos`, `tailrocks` and the first one creates issues); `require_receipt_with_no_signers_is_a_config_error`.
- Docs: `docs/setup.md` (the `[apply]` table, that it is read from GitHub only, and the receipt as a mistake guard whose strength is the 1Password setting "ask for every request"), `README.md`, `docs/structure.md` (child `receipt`) and `CHANGELOG.md` heading `## 0.7.0`. Name `apply::receipt::require` as the function that enforces the rule. The docs say, in these words, that the workflow gate is the control and the receipt is a mistake guard.
- `apply::preflight` (task `Give apply an options builder and one ordered preflight`): add the line of step 5 (`receipt::require`) and extend `preflight_reads_in_the_documented_order`.

## Steps

1. Write the failing Rust tests.
2. Write the `[apply]` config table and its check, then `receipt.rs`, and add its line (step 5) to `apply::preflight`.
3. Edit the docs and `CHANGELOG.md`.
4. Run the Done when commands, and list in the pull request each mutation and the test it turned red: verify with any key; skip the digest check; require the receipt in a dry run; read `require_receipt` from `--config`; find `ssh-keygen` on `PATH`.

## Done when

- [ ] `cargo nextest run -p taskrock --locked -E 'binary(apply_receipt)'` exits 0 and its summary line has `16 tests run` and no `failed`
- [ ] `git grep -c 'mistake guard' -- docs/setup.md` prints a number above 0, and `git grep -c 'workflow' -- docs/setup.md` prints a number above 0 (the text says which layer is the control)
- [ ] `cargo run --locked --quiet -p taskrock -- check crates/taskrock/fixtures/config-receipt.toml` exits 0
- [ ] `cargo run --locked --quiet -p taskrock -- check crates/taskrock/fixtures/config-receipt-nosigners.toml >/dev/null 2>&1; test $? -ne 0` exits 0 (`require_receipt = true` with no `signers` is a config error)
- [ ] `mise run check` exits 0

## Out of scope

- The review app: the signer, the `POST /api/receipt` route and the page text (task `Confirm and create`).
- Creating the key in 1Password and registering its public key in an organization config (the owner task `Create the apply signing key in 1Password`). Creating the write credential (the owner task `Create the apply credential`).
- A signature for a dry run, for the taskrock plan or for any apply whose organization does not set `require_receipt`.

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
