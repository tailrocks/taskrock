+++
key = "T-JOURNAL"
title = "`apply --journal`: record each issue and the stop reason in a file"
type = "Task"
parent = "E-STOP"
blocked_by = ["T-RESUME"]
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

`taskrock apply <draft> --journal <file>` appends one JSON line for the start of the run, one for each issue it creates or finds, and one for the stop (done, budget or rate limit). The file is the append-only log of the run (the audit trail and the record of what happened between two writes of the result file). The review app reads the result file of the task `apply --result`, not this one; both are fed by the same events. It holds no secret and is safe to commit.

## Decisions already made

- Lines, each a compact JSON object, written and flushed when the event happens:
  - `{"event":"start","plan":"<id>","at":"<UTC ISO 8601>","total":<issues in the draft>,"to_create":<issues not on GitHub yet>}`
  - `{"event":"issue","key":"<key>","outcome":"created"|"exists","repo":"<owner/name>","number":<n>,"url":"<url>","at":"<UTC ISO 8601>"}`
  - `{"event":"stop","reason":"done"|"budget"|"rate_limit","created":<n>,"at":"<UTC ISO 8601>"}`
- The file is opened for append and created when missing, with its folder. Nothing is rewritten, so a rerun adds a new `start`, the `exists` lines of earlier work and the new `created` lines. A reader takes the last `issue` line of each key. A dry run writes nothing.
- New file `crates/taskrock/src/apply/journal.rs` (declared as `mod journal;`): `pub(super) struct Journal { file: Option<std::fs::File> }` with `open(path: Option<&Path>) -> Result<Self, Error>`, `start(..)`, `issue(..)`, `stop(..)`. `Options` gets `pub journal: Option<PathBuf>` (update every literal). `apply/create.rs` and `apply/existing.rs` call `issue` at the place of their progress lines; `apply::run` calls `stop` for every end, error ends included. CLI: `#[arg(long, value_name = "FILE")] journal: Option<PathBuf>`.
- Tests, `crates/taskrock/tests/apply_journal.rs` with `FakeGh`: `a_run_writes_start_issues_and_stop`; `a_budget_stop_is_recorded` (`--max-create 2`: two `created` lines and the stop `budget`); `a_rate_limit_stop_is_recorded`; `a_rerun_appends_and_marks_exists`; `a_dry_run_writes_nothing`; and a binary test `journal_flag_is_listed_in_help`.
- Docs: `docs/setup.md` (`apply`), `README.md`, `docs/structure.md` (child `journal`), `CHANGELOG.md` heading `## 0.6.0`.

## Steps

1. Write the failing tests.
2. Write `journal.rs`, the option and the flag.
3. Call it from the places of the progress lines and from `apply::run`.
4. Edit the docs and `CHANGELOG.md`; run the Done when commands.
5. List in the pull request each mutation and the test it turned red: write the stop line only on success; truncate the file; write in a dry run.

## Done when

- [ ] `cargo nextest run -p taskrock --locked -E 'binary(apply_journal)'` exits 0 and its summary line has `6 tests run` and no `failed`
- [ ] `cargo run --locked --quiet -p taskrock -- apply --help | grep -q -- '--journal'` exits 0
- [ ] `mise run check` exits 0

## Out of scope

- Reading the journal (the review app does it).
- Rotating or compacting the file.
