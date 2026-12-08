+++
key = "T-JSON-PRE"
title = "Prefactor `check`: a finding with a severity, `require_clean`, and a `lib.rs` of at most 150 lines"
type = "Task"
parent = "E-DRAFT"
blocked_by = []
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

`check` and `apply` count errors only, through one function, and `crates/taskrock/src/lib.rs` is at most 150 lines. Nothing a user can see changes: every finding of every existing rule still prints as `<file>: <message>`, with the same exit code. This is the first of four tasks that replace the task of old `check --json` (`T-JSON-PRE`, `T-JSON-EXP`, `T-JSON-MIG`, `T-JSON`): prefactor, expand, migrate, contract.

## Decisions already made

- New file `crates/taskrock/src/draft/check/rule.rs` (declared in `draft/check.rs`): `pub enum Severity { Error, Warning }` and `pub enum Rule { Untyped, #[cfg(test)] TestWarning }` with `impl Rule { pub fn id(self) -> &'static str; pub fn severity(self) -> Severity }`. `Untyped` has id `untyped` and severity `Error`; it is the old path of the expand and contract steps and is deleted by `T-JSON`. `TestWarning` has id `test-warning` and severity `Warning`, and `check` pushes it for an issue whose title starts with `[test-warning]` only under `#[cfg(test)]`, so the tests below can feed the pipeline a warning.
- `Finding` (in `draft/check.rs`) becomes `{ file: String, key: Option<String>, rule: Rule, message: String }`. The one constructor of this task is `Finding::untyped(file: String, message: String) -> Finding` (`key` None, `rule` `Rule::Untyped`); replace every `Finding { file, message }` literal by it, in `crates/taskrock/src` and `crates/taskrock/tests`. `Finding::is_error(&self) -> bool` is true when its rule's severity is `Error`.
- `pub fn require_clean(findings: &[Finding]) -> Result<(), Error>` in `draft/check.rs` prints every finding as `<file>: <message>` and returns `Err(Error::Check(n))` where `n` counts the errors only; with warnings alone it prints them and returns `Ok`. Use it in the two places that fail on any finding today: `run` in `draft/check.rs` (the two tests of `findings.is_empty()`) and `create_issues` in `crates/taskrock/src/apply.rs` (`if !findings.is_empty()`; step 4 of `apply::preflight` once the task `T-OPTS` has moved it). The text of `check` prints `OK <n> issues` when there is no finding and, after the warning lines, `OK <n> issues, <w> warnings` when there are only warnings; it exits 0 then.
- New file `crates/taskrock/src/draft/command.rs` (declared `pub mod command;` in `draft.rs`) with `pub fn run(path: &Path, coverage: bool, config_file: Option<&Path>) -> Result<(String, u8), Error>`: the body of `fn check` of `lib.rs`, moved with no change of behavior. `lib.rs` calls it. `lib.rs` has at most 150 lines after this task.
- Tests: `crates/taskrock/src/draft/check/severity_tests.rs` (declared in `check.rs`, listed in `docs/structure.md`): `check_prints_ok_with_warnings` (a `Scratch` copy of `draft-good` with the title of `T01` starting `[test-warning]`: `check::run` prints the warning line and returns `OK 4 issues, 1 warnings`, and the binary exit code is 0) and `require_clean_counts_errors_only` (one warning gives `Ok`, one error and one warning give `Error::Check(1)`). `crates/taskrock/src/apply/severity_tests.rs` (declared in `apply.rs`): `apply_ignores_a_warning` (`create_issues` with `FakeGh` on that copy does not return `Error::Check`).
- Docs: `docs/structure.md`: the `draft` row names `command` and `check::rule`; the file list names the two test files. `CHANGELOG.md`, heading `## 0.6.0` (add it above `## 0.5.3` when missing; a pull request that finds it present keeps both sides): a bullet "`check` and `apply` count errors only; warnings print and do not fail".
- Other tasks run in parallel and edit the same docs and the same `CHANGELOG.md` heading. The pull request that merges second rebases and keeps both bullets.

## Steps

1. Run `check` on every folder of `crates/taskrock/fixtures/draft-*` with the binary of the base commit and save, for each, the standard output, the standard error and the exit code in a scratch file `before.txt` outside the repository.
2. Write the three failing tests.
3. Add `rule.rs`, change `Finding`, and replace every literal by `Finding::untyped`.
4. Add `require_clean` and use it in `check::run` and `create_issues`.
5. Create `command.rs`, move the body of `fn check` into it, and shrink `lib.rs`.
6. Edit `docs/structure.md` and `CHANGELOG.md`.
7. Run the Done when commands.

## Done when

- [ ] `cargo nextest run -p taskrock --locked -E 'test(check_prints_ok_with_warnings) | test(require_clean_counts_errors_only) | test(apply_ignores_a_warning)'` exits 0 and its summary line has `3 tests run` and no `failed`
- [ ] `test "$(wc -l < crates/taskrock/src/lib.rs)" -le 150` exits 0
- [ ] `for f in crates/taskrock/fixtures/draft-*; do echo "== $f"; cargo run --locked --quiet -p taskrock -- check "$f" 2>&1; echo "exit $?"; done | diff - before.txt` exits 0 with no output (the same bytes as step 1: no output changed)
- [ ] `mise run check` exits 0

## Out of scope

- A rule id for any existing rule, `at`, `read_lenient`, hashes and `--json` (the next three tasks).
- Any change of a message text.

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
