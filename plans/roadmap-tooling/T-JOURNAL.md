+++
key = "T-JOURNAL"
title = "`apply --journal`: record each issue and the stop reason in a file"
type = "Task"
parent = "E-STOP"
blocked_by = ["T-RESUME", "T-OPTS", "T-JSON"]
milestone = "v0.6.0"
agent = "tailrocks-systems-engineer"
runtime = "claude"
model = "claude-sonnet-5-5"
effort = "high"
review_agent = "tailrocks-code-reviewer"
review_runtime = "codex"
review_model = "gpt-6.2-sol"
review_effort = "high"
+++
## Outcome

`taskrock apply <draft> --journal <file>` appends one JSON line for the start of the run, one for each issue it creates or finds, and one for the stop (done, budget or rate limit). The file is the append-only log of the run (the audit trail and the record of what happened between two writes of the result file). The review app reads the result file of the task `apply --result`, not this one; both are fed by the same events. It holds no secret and is safe to commit. It is also the one input to adoption: a rerun adopts an existing issue that holds a marker when this file lists the key at that address (task `apply adopts only issues it can prove are its own`), and the workflow of the first ChainArgos apply commits it between runs.

## Decisions already made

- Lines, each a compact JSON object, written and flushed when the event happens:
  - `{"event":"start","plan":"<id>","digest":"<plan.digest of the draft or null>","at":"<UTC ISO 8601>","total":<issues in the draft>,"to_create":<issues not on GitHub yet>}` (the digest says which draft this run applied; a resume with another digest is detected from it by `require_unchanged` below)
  - `{"event":"issue","key":"<key>","outcome":"created"|"exists","repo":"<owner/name>","number":<n>,"id":<database id of the issue>,"url":"<url>","hash":"<the approval hash of the issue in this run's draft>","at":"<UTC ISO 8601>"}`
  - `{"event":"stop","reason":"done"|"budget"|"rate_limit","created":<n>,"at":"<UTC ISO 8601>"}`
- A resume that changes the draft. `apply::journal::require_unchanged(draft, journal_path, allow: bool) -> Result<(), Error>` (a line of `apply::preflight` right after the listing, step 7 of its documented order, and before the marks gate of step 8) reads the last `start` line and the last `issue` line of each key of the existing journal. When the `digest` of that `start` line differs from `plan.digest` of the draft in front of `apply` and at least one issue that exists on GitHub has a `hash` in the journal that differs from its hash now, it prints `changed <key> <file>` for each and returns `Error::Refused("<n> issues that exist were edited since the last run, and apply never updates an issue that exists: run with --allow-draft-change to go on without them")`. `--allow-draft-change` (`ApplyArgs.allow_draft_change: bool`, `Options.allow_draft_change`, `Default` false) lets the run go on; the issues that exist stay as GitHub has them. A missing journal, an unreadable one and a run without `--journal` skip the check (the journal never decides what is created). The `id` is the database id that a blocker link needs (`{"issue_id": <id>}`), so a pass that has no access to the blocking issue's repository can still link to it. Add the line to `preflight` and extend `preflight_reads_in_the_documented_order`; `T-JOURNAL` is blocked by the task `check --json` for `draft::approval::hashes`.
- The file is opened for append and created when missing, with its folder. Nothing is rewritten, so a rerun adds a new `start`, the `exists` lines of earlier work and the new `created` lines. A reader takes the last `issue` line of each key. A dry run writes nothing.
- New file `crates/taskrock/src/apply/journal.rs` (declared as `mod journal;`): `pub(super) struct Journal { file: Option<std::fs::File> }` with `open(path: Option<&Path>) -> Result<Self, Error>`, `start(..)`, `issue(..)`, `stop(..)`. It also has `pub(super) fn listed(path: &Path) -> BTreeMap<String, (String, u64)>`, the key to (url, id) of the last `issue` line of each key (a missing or unreadable file gives an empty map; a line that does not parse is skipped), which the tasks `apply adopts only issues it can prove are its own` and the one-owner passes read. `Options` gets `pub journal: Option<PathBuf>` (`Default` gives `None`; no literal changes since the task T-OPTS). `apply/create.rs` and `apply/existing.rs` call `issue` at the place of their progress lines; `apply::run` calls `stop` for every end, error ends included. CLI: `#[arg(long, value_name = "FILE")] journal: Option<PathBuf>` on `ApplyArgs`, copied by `From<&ApplyArgs> for Options`.
- Tests, `crates/taskrock/tests/apply_journal.rs` with `FakeGh`: `a_run_writes_start_issues_and_stop`; `the_start_line_carries_the_plan_digest` (equal to `plan.digest` of `check --json` for the same folder); `an_issue_line_carries_its_hash_and_id`; `listed_returns_the_last_url_and_id_of_each_key` (a journal with two runs and a half-written last line: the map holds the newest line of each key and skips the broken one); `a_changed_existing_issue_needs_allow_draft_change` (a journal of a first run, then `T01` edited: the second run is `Err(Error::Refused)` with `changed T01 T01.md` and no write; with `--allow-draft-change` it goes on and does not touch `T01`); `an_unchanged_resume_needs_no_flag`; `a_budget_stop_is_recorded` (`--max-create 2`: two `created` lines and the stop `budget`); `a_rate_limit_stop_is_recorded`; `a_rerun_appends_and_marks_exists`; `a_dry_run_writes_nothing`; and a binary test `journal_flag_is_listed_in_help`.
- Docs: `docs/setup.md` (`apply`), `README.md`, `docs/structure.md` (child `journal`), `CHANGELOG.md` heading `## 0.6.0`.

## Steps

1. Write the failing tests.
2. Write `journal.rs`, the option and the flag.
3. Call it from the places of the progress lines and from `apply::run`.
4. Edit the docs and `CHANGELOG.md`; run the Done when commands.
5. List in the pull request each mutation and the test it turned red: write the stop line only on success; truncate the file; write in a dry run.

## Done when

- [ ] `cargo nextest run -p taskrock --locked -E 'binary(apply_journal)'` exits 0 and its summary line has `11 tests run` and no `failed`
- [ ] `cargo run --locked --quiet -p taskrock -- apply --help | grep -q -- '--journal'` exits 0
- [ ] `mise run check` exits 0

## Out of scope

- Adopting an issue because the journal lists it, and the one-owner passes (task `apply adopts only issues it can prove are its own`). This task only writes the journal and offers `listed`.
- Reading the journal in the review app.
- Rotating or compacting the file.

## Capabilities

Declared in the plan and approved with this draft's digest. A builder session gets the service-account token of each vault under `credentials` and no other, and writes outside a pull request only through the protected workflow named in `external_writes`; the launcher reads this block from the approved commit, never from the issue text.

```toml
credentials = []
external_writes = []
grants = []
denies = []
owner_login = false
admin_scope = false
risk = ["data-migration"]
```
