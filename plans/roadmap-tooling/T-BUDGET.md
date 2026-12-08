+++
key = "T-BUDGET"
title = "`apply --max-create`: stop before the next write and resume on a rerun"
type = "Task"
parent = "E-STOP"
blocked_by = ["T-RATE", "T-OPTS", "T-REPO2", "T-CFGCHK", "T-PROJ", "T-OWNERS", "T-MARKS"]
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

- A write is every `POST` or `PATCH` that `apply` sends: the one that creates an issue (with its parent link and fields in the same call), the one that adds a blocker, the one that adds an item to a project (`add_to_project`), the one that sets a Status (`status::change`) and the one that adds an issue to the portfolio. GitHub's limits of 500 content writes an hour and 80 a minute count all of them, not only creations: the ChainArgos plan (859 issues in 38 repositories) makes 859 creations and 1,581 blocker writes (1,102 inside a plan and 479 across plans), then a project add and a Status change for the issues that need them: more than 2,400 writes before the first project item. Counting creations alone left the last thousand writes unbudgeted, so the last run always ended in a rate limit that nobody could predict.
- New file `crates/taskrock/src/apply/budget.rs`, declared in `apply.rs` as `pub mod budget;` (the type is public because `Options` holds it): `#[derive(Debug, Clone)] pub struct Budget { max: Option<u32>, spent: std::cell::Cell<u32> }` with `pub fn new(max: Option<u32>) -> Self`, `pub fn unlimited() -> Self` and `pub fn spend(&self) -> Result<(), Error>`. `spend` returns `Error::CreateBudget { created: <spent> }` when `max` is `Some(m)` and `spent >= m`; otherwise it adds 1 to `spent` and returns `Ok`. `pub fn spent(&self) -> u32`.
- `crates/taskrock/src/error.rs`: new variant `CreateBudget { created: u32 }` with `#[error("stopped after {created} writes (--max-create); run the same command again")]`, exit code 10, and `is_resumable` true.
- `crates/taskrock/src/apply.rs`: `Options` gets `pub budget: Budget`; `impl Default for Options` (task T-OPTS) sets `Budget::unlimited()`, so no literal changes.
- `spend()` is called at the start of `create::create_one`, before each blocker `POST` in `blockers::link_blockers`, before each item add in `project::add_to_project`, before each Status change in `status::change` and before each add in `portfolio::add_to_portfolio`, and in no other place. `link_blockers` takes `&Options` instead of `dry_run: bool` for it (`add_to_project`, `set_statuses` and `add_to_portfolio` already take it). After every write that is not a creation (a blocker, a project add, a Status change, a portfolio add) the function sleeps `options.pause` like a creation does, so those writes also stay under 80 a minute. A dry run calls neither.
- `crates/taskrock/src/cli.rs`, `ApplyArgs`: `#[arg(long, value_name = "N", value_parser = clap::value_parser!(u32).range(1..))] max_create: Option<u32>`. `impl From<&ApplyArgs> for Options` builds `Budget::new(args.max_create)`.
- The error propagates with `?`: `apply::run` does not catch it, so no later phase (project items, Statuses, portfolio) runs after a stop. A rerun does them: they read the current state before they write. The order of the phases is an invariant and a test proves it: an issue is never added to a project before every blocker of the plan exists (a task that is in the project and has no blocker yet could be taken and built too early). `docs/design.md` gets one line that says so.
- Tests, through `taskrock::run` or `apply::run` with `FakeGh` (copy the replies from `crates/taskrock/src/apply/tests.rs` and `apply/links/flow_tests.rs`; `github::send` shows the text of a `POST` call):
  - `crates/taskrock/tests/apply_resume.rs`:
    - `every_write_is_counted`: with all four issues and every blocker present and no project item, `--max-create 1` makes exactly one call that contains `projectsV2` (the first project add) and returns `Err(Error::CreateBudget { created: 1 })`; with the project items present and no Status, `--max-create 1` makes exactly one `PATCH`.
    - `no_project_write_before_blockers`: `draft-good` with `--max-create 5` (four creations and one blocker) ends in `Err(Error::CreateBudget { created: 5 })` and `FakeGh::calls()` holds no call that contains `projectsV2` and is a `POST` or a `PATCH`.
    - `max_create_stops_before_the_next_write`: `draft-good` (4 issues), `--max-create 2`: exactly two calls contain `POST repos/tailrocks/holla/issues`, the result is `Err(Error::CreateBudget { created: 2 })`, and `report()` gives code 10.
    - `a_rerun_creates_only_the_missing_issues`: a second run, whose listing holds the first two issues with their markers, makes exactly two `POST` calls for the other two keys and returns `Ok`.
    - `a_rate_limit_on_the_third_creation_resumes`: the third issue `POST` answers `FakeGh::rate_limited`; the result is `Err(Error::RateLimited { .. })`; a rerun like the previous one converges with no duplicate marker.
    - `blockers_count_against_the_budget`: with all issues present and no blocker, `--max-create 1` makes one blocker `POST` and stops.
    - `a_dry_run_spends_nothing`: `--dry-run --max-create 1` prints every `would create` line and returns `Ok`.
  - `crates/taskrock/tests/apply_budget_cli.rs`, binary tests: `max_create_zero_is_a_wrong_argument` (`apply <draft> --max-create 0` exits 2) and `apply_help_lists_max_create`.
- Docs: `docs/design.md`: one line, "an issue is never added to a project before every blocker of the plan exists" (the other tasks edit the same file; the pull request that merges second keeps both). `docs/setup.md`, the `apply` row: describe `--max-create <n>`, the exit code 10, the message, and that `apply::budget::Budget::spend` is where the limit is enforced and that every `POST` and `PATCH` counts. `README.md`: the `apply` row. `docs/structure.md`: the `apply` row (child `budget`). `CHANGELOG.md`, heading `## 0.6.0`: a bullet.

## Steps

1. Write the failing tests.
2. Add `budget.rs` and the `CreateBudget` variant.
3. Add `budget` to `Options` (and to its `Default`) and to `From<&ApplyArgs>`.
4. Call `spend()` in `create_one`, `link_blockers`, `add_to_project`, `status::change` and `add_to_portfolio`; sleep `options.pause` after the non-creating writes.
5. Add the flag to `cli.rs` and `lib.rs`.
6. Edit the docs and `CHANGELOG.md`.
7. Run the Done when commands.
8. List in the pull request each mutation and the test it turned red: count project items; spend after the write; drop `spend` from `link_blockers`; drop it from `status::change`; count creations only.

## Done when

- [ ] `cargo nextest run -p taskrock --locked -E 'binary(apply_resume) | binary(apply_budget_cli)'` exits 0 and its summary line has `9 tests run` and no `failed`
- [ ] `cargo run --locked --quiet -p taskrock -- apply crates/taskrock/fixtures/draft-good --max-create 0` exits 2
- [ ] `git grep -c 'spend()' -- crates/taskrock/src/apply/create.rs crates/taskrock/src/apply/blockers.rs crates/taskrock/src/apply/project.rs crates/taskrock/src/apply/status.rs crates/taskrock/src/apply/portfolio.rs` prints one line for each of the five files, each ending in `:1`
- [ ] `git grep -c 'never added to a project before every blocker' -- docs/design.md` prints `1`
- [ ] `cargo nextest run -p taskrock --locked -E 'binary(layout)'` exits 0
- [ ] `mise run check` exits 0

## Out of scope

- A scheduler or a sleep inside `apply`.
- Running the live sandbox tests.

## Capabilities

Declared in the plan and approved with this draft's digest. A builder session gets the service-account token of each vault under `credentials` and no other, and writes outside a pull request only through the protected workflow named in `external_writes`; the launcher reads this block from the approved commit, never from the issue text.

```toml
credentials = []
external_writes = []
grants = []
denies = ["github-issues:write"]
owner_login = false
admin_scope = false
risk = ["external-write"]
```
