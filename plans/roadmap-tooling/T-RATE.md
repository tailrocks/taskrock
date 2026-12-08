+++
key = "T-RATE"
title = "A GitHub rate limit ends a command with `Error::RateLimited` and exit code 10"
type = "Task"
parent = "E-STOP"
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

When `gh` still reports a rate limit after its retries, `RealGh` returns `Error::RateLimited { wait }` instead of `Error::Gh`. Every command that hits it prints one line without the prefix `error:` and exits with code 10. The line names the wait when GitHub's primary limit gives it.

## Decisions already made

- `crates/taskrock/src/error.rs`:
  - new variant `RateLimited { wait: Option<std::time::Duration> }` (`wait: None` means that the limit gave no time: a secondary limit, or a limit of a kind that `wait_from` cannot read; the result file of the task `apply --result` then writes `resumeAt` `null`) with `#[error("stopped on the GitHub rate limit; run the same command again {}", .wait.map_or_else(|| "later".to_owned(), minutes))]`, where `fn minutes(wait: Duration) -> String` returns `in about <m> minutes` with `m = max(1, ceil(seconds / 60))` (`in about 1 minutes` is wrong: return `in about 1 minute` for `m == 1`).
  - `exit_code()` returns 10 for `RateLimited`.
  - `pub fn is_resumable(&self) -> bool` is true for `RateLimited` (the budget task adds the second variant).
  - `pub fn report(&self) -> (String, u8)` returns the line to print on standard error and the exit code: for a resumable error the message as is, for any other `format!("error: {self}")`. `main.rs` prints the line and exits with the code, and keeps no logic of its own.
- `crates/taskrock/src/gh.rs`:
  - `RealGh` gets `pub program: std::ffi::OsString`, `"gh"` in `Default`, used by `run_once` instead of the literal `gh` (add the parameter).
  - In `Gh::run for RealGh`: only `stderr` that contains `rate limit` (lower-cased) ends as `Error::RateLimited` when the retries are used up, with `wait` from the new `fn reset_wait(&self) -> Option<Duration>`: it runs `gh api rate_limit` once through `run_once`, and parses stdout with the pure function `fn wait_from(json: &str, now: u64) -> Option<Duration>`. `wait_from` reads both buckets that `apply` uses, `.resources.core` (REST) and `.resources.graphql` (the project and Status calls), and returns `Some(Duration::from_secs(max(reset - now)))` over the buckets whose `remaining` is 0 and whose `reset` is a number, and `None` otherwise (a secondary limit, where `remaining` is above 0 in both, and bad JSON). A run that is stopped by the GraphQL limit therefore has a wait, and `wait: None` stays for a secondary limit. A failure of the extra call gives `None`. The text `unknown owner type` keeps ending as `Error::Gh` after its retries.
- `crates/taskrock/src/gh/fake.rs`: `FakeGh::rate_limited(self, when: &str, wait: Option<Duration>) -> Self`. The reply type of `Reply.stdout` becomes an enum with the cases `Ok(String)`, `Fail { stderr, stdout }` and `RateLimited(Option<Duration>)`; `run` returns `Error::RateLimited { wait }` for the last.
- Tests:
  - `crates/taskrock/src/gh/tests.rs` (at most 150 lines; else a sibling `rate_tests.rs` listed in `docs/structure.md`): `wait_from` with `core.remaining` 0 and `core.reset` now+90 gives 90 seconds; with `remaining` 5 in both buckets gives `None`; with bad JSON gives `None`; `graphql_limit_reads_resources_graphql` (`core.remaining` 4000 and `graphql.remaining` 0 with `reset` now+300 gives 300 seconds; both at 0 gives the larger wait).
  - `#[cfg(unix)]` test `a_rate_limit_after_the_retries_is_a_typed_error` in a new `crates/taskrock/src/gh/program_tests.rs` (declared in `gh.rs`, listed in `docs/structure.md`): write an executable shell script named `gh` into a `Scratch` folder that prints `gh: API rate limit exceeded (HTTP 403)` to standard error and exits 1, except for a call whose arguments contain `rate_limit`, where it prints `{"resources":{"core":{"remaining":0,"reset":<now+600>}}}`. `RealGh { retries: 1, wait: Duration::ZERO, program: <script> }` returns `Error::RateLimited` with a wait between 590 and 600 seconds. A second script that prints `unknown owner type` gives `Error::Gh`.
  - `crates/taskrock/src/error/tests.rs`: `report()` of `RateLimited { wait: Some(Duration::from_secs(61)) }` is (`stopped on the GitHub rate limit; run the same command again in about 2 minutes`, 10); with `None` it ends with `again later`; of `Error::Check(3)` it is (`error: 3 problems in the draft`, 1); of `Error::Refused("x")` it is (`error: x`, 3).
  - `crates/taskrock/tests/apply_rate_limit.rs`: with `taskrock::run` and `FakeGh::new().rate_limited("issues", None)`, `apply crates/taskrock/fixtures/draft-good` returns `Err(Error::RateLimited { wait: None })`, and `error.report().1` is 10.
- Docs: `docs/structure.md`: the `gh` row (`RealGh` retries five times, then `Error::RateLimited`; `RealGh.program`), the `error` row (exit codes 1, 3 and 10, `report`), the "How a command reaches GitHub" step 5 and the test lists. `docs/setup.md`: the `apply` row says that a rate limit stops it with exit code 10 and that running the same command again finishes the work. `CHANGELOG.md`, heading `## 0.6.0`: a bullet.

## Steps

1. Write the failing tests.
2. Add the variant, `report`, `is_resumable` and the exit code.
3. Change `RealGh` (`program`, `reset_wait`, `wait_from`).
4. Add `FakeGh::rate_limited`.
5. Make `main.rs` use `report`.
6. Edit the docs and `CHANGELOG.md`.
7. Run the Done when commands.
8. List in the pull request each mutation and the test it turned red: map `unknown owner type` to `RateLimited`; return `Some` for a secondary limit; read only the `core` bucket; return exit code 1.

## Done when

- [ ] `cargo nextest run -p taskrock --locked -E 'test(a_rate_limit_after_the_retries_is_a_typed_error) | binary(apply_rate_limit) | test(wait_from) | test(graphql_limit_reads_resources_graphql) | test(error::tests)'` exits 0 and its summary line has `passed` and no `failed`
- [ ] `cargo nextest run -p taskrock --locked -E 'binary(layout)'` exits 0
- [ ] `git grep -n 'eprintln!("error' -- crates/taskrock/src/main.rs` exits 1 with no output
- [ ] `mise run check` exits 0

## Out of scope

- `--max-create` (the next task).
- Reading the `Retry-After` header of a secondary limit: `gh` does not print it.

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
