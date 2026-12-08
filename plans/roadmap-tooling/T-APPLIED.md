+++
key = "T-APPLIED"
title = "`apply --result`: write the apply result file"
type = "Task"
parent = "E-STOP"
blocked_by = ["T-JOURNAL", "T-JSON", "T-OPTS"]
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

- The contract is the draft page `git show origin/plan/roadmap-tooling:plans/roadmap-tooling/_spec/apply-result.md` and the example `_spec/applied.example.json` (fetch the branch with `git fetch origin plan/roadmap-tooling`). It is the written schema: keys `schema`, `plan`, `digest`, `state` (`running`, `done`, `budget`, `rate_limit`, `failed`), `total`, `done`, `created`, `existing`, `failed`, `failures`, `startedAt`, `updatedAt`, `finishedAt`, `resumeAt`, `keyToIssue`, with the invariants of its Rules section. Copy the page to `docs/apply-result.md` and the four examples to `crates/taskrock/fixtures/apply-result/` as `budget.json`, `rate_limit.json` (`resumeAt` null), `rate_limit_primary.json` and `failed.json`. The checker `_spec/apply-result-check.ts` is not copied: `ResultFile::check` is its Rust form and the review app has its own.
- The file is output only. `apply` never reads it: what exists comes from the markers on GitHub (the task `apply resumes only from markers it wrote`), so a stale or deleted file changes nothing that `apply` creates.
- One source of events. The `Journal` of the task `apply --journal` has the three calls `start`, `issue` and `stop`. This task turns it into `Events` with two sinks, the append-only journal and the result file, both fed by the same three calls, so the two files cannot disagree about a count. `apply/result.rs` (declared as `mod result;`) holds `pub(super) struct ResultFile` (a serde struct with `rename_all = "camelCase"` and `deny_unknown_fields`, the type that the tests read the file with), the invariants as one function `fn check(&self) -> Result<(), String>` that the tests call, and the writer.
- Writing: at `start` (state `running`; `done` counts the issues found), after each issue at most once a second, and at every end that the process reaches, an error end included (the same places as `Journal::stop`); atomic (`<file>.tmp` in the same folder, then a rename). A dry run writes nothing. While the run works the writer keeps `updatedAt` fresh (a write after each issue, at most once a second, the resolution of the field). A process that is killed, Ctrl-C included, reaches no end: no signal crate is added and no promise is made; the file keeps `state` `running`, and the reader shows a `running` file whose `updatedAt` is older than 30 seconds as `interrupted` (the rule is in `docs/apply-result.md`). `digest` is `plan.digest` of the draft (the task `check --json`). A run that ends before it has listed GitHub writes `state` `failed`, `total` from the draft and `done` 0. `resumeAt` is the time that the rate-limit answer gives (`Error::RateLimited { wait: Some(wait) }`: the time of the write plus `wait`, UTC, whole seconds, a `Z`), only with `state` `rate_limit`; it is `null` for `wait: None` (a secondary limit) and for every other state.
- `Options` gets `pub result: Option<PathBuf>` (`Default` gives `None`; no literal changes since the task T-OPTS). CLI: `#[arg(long, value_name = "FILE")] result: Option<PathBuf>` on `ApplyArgs`, copied by `From<&ApplyArgs> for Options`.
- Tests, `crates/taskrock/tests/apply_result.rs` with `FakeGh`: `a_run_writes_the_final_state` (state `done`, `done == total`, `keyToIssue` has every key with its number and URL); `a_budget_stop_is_state_budget_with_no_resume_at`; `a_primary_rate_limit_stop_has_resume_at`; `secondary_limit_writes_resume_null` (`FakeGh::rate_limited(.., None)`: `state` `rate_limit`, `resumeAt` null, and the file passes `check`); `an_error_end_is_failed`; `a_rerun_counts_existing` (a second run: `created` 0, `existing` n); `the_invariants_hold_after_every_write` (read the file after each `FakeGh` call and call `check`); `a_failed_issue_is_listed_until_it_is_created`; `a_dry_run_writes_nothing`; `a_stale_file_is_overwritten_and_never_read` (a file with another plan id and `done` 9999 does not change what is created); `the_time_format_is_utc_whole_seconds_with_z` (every time in a written file matches `^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$`); `the_fixtures_parse` (the four files of `fixtures/apply-result/` parse into `ResultFile` and pass `check`; `rate_limit.json` has `resumeAt` null); and a binary test `result_flag_is_listed_in_help`.
- Docs: `docs/setup.md` (`apply`, a short subsection "Apply result" that links `docs/apply-result.md`), `README.md` (the `apply` row), `docs/structure.md` (child `result`, the fixture), `CHANGELOG.md` heading `## 0.6.0`: a bullet.

## Steps

1. Fetch the planning branch; copy the page and the example.
2. Write the failing tests.
3. Turn `Journal` into `Events`; write `result.rs`, the option and the flag.
4. Edit the docs and `CHANGELOG.md`; run the Done when commands.
5. List in the pull request each mutation and the test it turned red: write only at the end; rewrite the file in place with no rename; count `done` from the plan and not from `keyToIssue`; read the old file; write in a dry run; leave `resumeAt` set on a budget stop; write a fraction of a second; drop the file when `resumeAt` is null.

## Done when

- [ ] `cargo nextest run -p taskrock --locked -E 'binary(apply_result)'` exits 0 and its summary line has `13 tests run` and no `failed`
- [ ] `cargo run --locked --quiet -p taskrock -- apply --help | grep -q -- '--result'` exits 0
- [ ] `jq -e '.schema == 1 and .state == "budget" and .done == (.keyToIssue | length) and .done == .created + .existing' crates/taskrock/fixtures/apply-result/budget.json` exits 0
- [ ] `jq -e '.state == "rate_limit" and .resumeAt == null' crates/taskrock/fixtures/apply-result/rate_limit.json` exits 0, and `jq -e '.state == "rate_limit" and (.resumeAt | test("Z$"))' crates/taskrock/fixtures/apply-result/rate_limit_primary.json` exits 0
- [ ] `git grep -n -i 'ctrl-c\|sigint\|ctrlc' -- crates/taskrock/src crates/taskrock/Cargo.toml` exits 1 with no output (no signal handling and no signal crate), and `grep -c 'interrupted' docs/apply-result.md` prints a number above 0 (the reader rule is documented)
- [ ] `mise run check` exits 0

## Out of scope

- Reading the file (the review app does it).
- Rotating the journal or merging it with the result file.

## Capabilities

Declared in the plan and approved with this draft's digest. A builder session gets the service-account token of each vault under `credentials` and no other, and writes outside a pull request only through the protected workflow named in `external_writes`; the launcher reads this block from the approved commit, never from the issue text.

```toml
credentials = []
external_writes = []
grants = []
denies = []
owner_login = false
admin_scope = false
risk = []
```
