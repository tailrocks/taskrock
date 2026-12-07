+++
key = "T-BUDGET"
title = "`apply --max-create`: stop before the next write and resume on a rerun"
type = "Task"
parent = "E-STOP"
blocked_by = ["T-RATE"]
milestone = "v0.6.0"
agent = "tailrocks-systems-engineer"
runtime = "codex"
model = "gpt-6.1-terra"
effort = "high"
review_agent = "tailrocks-code-reviewer"
review_runtime = "claude"
review_model = "claude-opus-5-5"
review_effort = "high"
+++
## Outcome

`taskrock apply <draft> --max-create <n>` stops before its (n+1)th write, prints how many writes it made, and exits with code 10. The same command run again creates only the missing issues and blockers, and so does a run that a rate limit stopped.

## Decisions already made

- A write is one `POST` that creates an issue (with its parent link and fields in the same call) or one `POST` that adds a blocker. Adding a project item and setting a Status are not counted.
- New file `crates/taskrock/src/apply/budget.rs`, declared in `apply.rs` as `pub mod budget;` (the type is public because `Options` holds it): `#[derive(Debug, Clone)] pub struct Budget { max: Option<u32>, spent: std::cell::Cell<u32> }` with `pub fn new(max: Option<u32>) -> Self`, `pub fn unlimited() -> Self` and `pub fn spend(&self) -> Result<(), Error>`. `spend` returns `Error::CreateBudget { created: <spent> }` when `max` is `Some(m)` and `spent >= m`; otherwise it adds 1 to `spent` and returns `Ok`. `pub fn spent(&self) -> u32`.
- `crates/taskrock/src/error.rs`: new variant `CreateBudget { created: u32 }` with `#[error("stopped after {created} writes (--max-create); run the same command again")]`, exit code 10, and `is_resumable` true.
- `crates/taskrock/src/apply.rs`: `Options` gets `pub budget: Budget`. Update every literal of `Options` (`lib.rs`, `apply/tests.rs`, `crates/taskrock/tests/sandbox_apply.rs`; use `Budget::unlimited()`).
- `spend()` is called at the start of `create::create_one` and before each blocker `POST` in `blockers::link_blockers`, and in no other place. A dry run does not call it.
- `crates/taskrock/src/cli.rs`, `Command::Apply`: `#[arg(long, value_name = "N", value_parser = clap::value_parser!(u32).range(1..))] max_create: Option<u32>`. `lib.rs` builds `Budget::new(*max_create)`.
- The error propagates with `?`: `apply::run` does not catch it, so no later phase (project items, Statuses, portfolio) runs after a stop. A rerun does them: they read the current state before they write.
- Tests, through `taskrock::run` or `apply::run` with `FakeGh` (copy the replies from `crates/taskrock/src/apply/tests.rs` and `apply/links/flow_tests.rs`; `github::send` shows the text of a `POST` call):
  - `crates/taskrock/tests/apply_resume.rs`:
    - `max_create_stops_before_the_next_write`: `draft-good` (4 issues), `--max-create 2`: exactly two calls contain `POST repos/tailrocks/holla/issues`, the result is `Err(Error::CreateBudget { created: 2 })`, and `report()` gives code 10.
    - `a_rerun_creates_only_the_missing_issues`: a second run, whose listing holds the first two issues with their markers, makes exactly two `POST` calls for the other two keys and returns `Ok`.
    - `a_rate_limit_on_the_third_creation_resumes`: the third issue `POST` answers `FakeGh::rate_limited`; the result is `Err(Error::RateLimited { .. })`; a rerun like the previous one converges with no duplicate marker.
    - `blockers_count_against_the_budget`: with all issues present and no blocker, `--max-create 1` makes one blocker `POST` and stops.
    - `a_dry_run_spends_nothing`: `--dry-run --max-create 1` prints every `would create` line and returns `Ok`.
  - `crates/taskrock/tests/apply_budget_cli.rs`, binary tests: `max_create_zero_is_a_wrong_argument` (`apply <draft> --max-create 0` exits 2) and `apply_help_lists_max_create`.
- Docs: `docs/setup.md`, the `apply` row: describe `--max-create <n>`, the exit code 10, the message, and that `apply::budget::Budget::spend` is where the limit is enforced. `README.md`: the `apply` row. `docs/structure.md`: the `apply` row (child `budget`). `CHANGELOG.md`, heading `## 0.6.0`: a bullet.

## Steps

1. Write the failing tests.
2. Add `budget.rs` and the `CreateBudget` variant.
3. Add `budget` to `Options` and fix every literal.
4. Call `spend()` in `create_one` and `link_blockers`.
5. Add the flag to `cli.rs` and `lib.rs`.
6. Edit the docs and `CHANGELOG.md`.
7. Run the Done when commands.
8. List in the pull request each mutation and the test it turned red: count project items; spend after the write; drop `spend` from `link_blockers`.

## Done when

- [ ] `cargo nextest run -p taskrock --locked -E 'binary(apply_resume) | binary(apply_budget_cli)'` exits 0 and its summary line has `7 tests run` and no `failed`
- [ ] `cargo run --locked --quiet -p taskrock -- apply crates/taskrock/fixtures/draft-good --max-create 0` exits 2
- [ ] `git grep -c 'spend()' -- crates/taskrock/src/apply/create.rs crates/taskrock/src/apply/blockers.rs` prints `crates/taskrock/src/apply/blockers.rs:1` and `crates/taskrock/src/apply/create.rs:1`
- [ ] `cargo nextest run -p taskrock --locked -E 'binary(layout)'` exits 0
- [ ] `mise run check` exits 0

## Out of scope

- A scheduler or a sleep inside `apply`.
- Counting project items or Statuses.
- Running the live sandbox tests.
