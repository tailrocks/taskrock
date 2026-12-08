+++
key = "T-APPLIED"
title = "`apply --result`: write the apply result file"
type = "Task"
parent = "E-STOP"
blocked_by = ["T-JOURNAL", "T-JSON"]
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

`taskrock apply <draft> --result <file>` writes the apply result file (schema 1): the state of the run, how many issues exist, how many failed, when a rate-limited run may continue, when it started and ended, and the map from each draft key to the GitHub issue made from it. It is the only file that the review app reads to show apply progress and the key-to-issue map, and `apply` is its only writer.

## Decisions already made

- The contract is the draft page `git show origin/plan/roadmap-tooling:plans/roadmap-tooling/_spec/apply-result.md` and the example `_spec/applied.example.json` (fetch the branch with `git fetch origin plan/roadmap-tooling`). It is the written schema: keys `schema`, `plan`, `digest`, `state` (`running`, `done`, `budget`, `rate_limit`, `failed`), `total`, `done`, `created`, `existing`, `failed`, `failures`, `startedAt`, `updatedAt`, `finishedAt`, `resumeAt`, `keyToIssue`, with the invariants of its Rules section. Copy the page to `docs/apply-result.md` and the example to `crates/taskrock/fixtures/apply-result/budget.json`.
- The file is output only. `apply` never reads it: what exists comes from the markers on GitHub (the task `apply resumes only from markers it wrote`), so a stale or deleted file changes nothing that `apply` creates.
- One source of events. The `Journal` of the task `apply --journal` has the three calls `start`, `issue` and `stop`. This task turns it into `Events` with two sinks, the append-only journal and the result file, both fed by the same three calls, so the two files cannot disagree about a count. `apply/result.rs` (declared as `mod result;`) holds `pub(super) struct ResultFile` (a serde struct with `rename_all = "camelCase"` and `deny_unknown_fields`, the type that the tests read the file with), the invariants as one function `fn check(&self) -> Result<(), String>` that the tests call, and the writer.
- Writing: at `start` (state `running`; `done` counts the issues found), after each issue at most once a second, and at every end including an error end and Ctrl-C (the same places as `Journal::stop`); atomic (`<file>.tmp` in the same folder, then a rename). A dry run writes nothing. `digest` is `plan.digest` of the draft (the task `check --json`). A run that ends before it has listed GitHub writes `state` `failed`, `total` from the draft and `done` 0. `resumeAt` is the time that GitHub's rate-limit answer gives, in UTC, only with `state` `rate_limit`.
- `Options` gets `pub result: Option<PathBuf>` (update every literal: `lib.rs`, `apply/tests.rs`, `tests/sandbox_apply.rs`). CLI: `#[arg(long, value_name = "FILE")] result: Option<PathBuf>`.
- Tests, `crates/taskrock/tests/apply_result.rs` with `FakeGh`: `a_run_writes_the_final_state` (state `done`, `done == total`, `keyToIssue` has every key with its number and URL); `a_budget_stop_is_state_budget_with_no_resume_at`; `a_rate_limit_stop_has_resume_at`; `an_error_end_is_failed`; `a_rerun_counts_existing` (a second run: `created` 0, `existing` n); `the_invariants_hold_after_every_write` (read the file after each `FakeGh` call and call `check`); `a_failed_issue_is_listed_until_it_is_created`; `a_dry_run_writes_nothing`; `a_stale_file_is_overwritten_and_never_read` (a file with another plan id and `done` 9999 does not change what is created); `the_fixture_parses` (`fixtures/apply-result/budget.json` parses into `ResultFile` and passes `check`); and a binary test `result_flag_is_listed_in_help`.
- Docs: `docs/setup.md` (`apply`, a short subsection "Apply result" that links `docs/apply-result.md`), `README.md` (the `apply` row), `docs/structure.md` (child `result`, the fixture), `CHANGELOG.md` heading `## 0.6.0`: a bullet.

## Steps

1. Fetch the planning branch; copy the page and the example.
2. Write the failing tests.
3. Turn `Journal` into `Events`; write `result.rs`, the option and the flag.
4. Edit the docs and `CHANGELOG.md`; run the Done when commands.
5. List in the pull request each mutation and the test it turned red: write only at the end; rewrite the file in place with no rename; count `done` from the plan and not from `keyToIssue`; read the old file; write in a dry run; leave `resumeAt` set on a budget stop.

## Done when

- [ ] `cargo nextest run -p taskrock --locked -E 'binary(apply_result)'` exits 0 and its summary line has `11 tests run` and no `failed`
- [ ] `cargo run --locked --quiet -p taskrock -- apply --help | grep -q -- '--result'` exits 0
- [ ] `jq -e '.schema == 1 and .state == "budget" and .done == (.keyToIssue | length) and .done == .created + .existing' crates/taskrock/fixtures/apply-result/budget.json` exits 0
- [ ] `mise run check` exits 0

## Out of scope

- Reading the file (the review app does it).
- Rotating the journal or merging it with the result file.
