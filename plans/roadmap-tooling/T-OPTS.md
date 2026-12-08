+++
key = "T-OPTS"
title = "Give `apply` an options builder and one ordered `preflight`"
type = "Task"
parent = "E-DRAFT"
blocked_by = ["T-JSON"]
milestone = "v0.6.0"
agent = "tailrocks-architect"
runtime = "claude"
model = "claude-sonnet-5-5"
effort = "high"
review_agent = "tailrocks-code-reviewer"
review_runtime = "codex"
review_model = "gpt-6.2-sol"
review_effort = "high"
+++
## Outcome

`taskrock apply` is built so that eight later tasks can each add a flag and a gate with one line, without editing the same struct literals and the same function at eleven places. `apply::Options` has a `Default`, the arguments of the `apply` command are one struct that converts into it, and the work before the first write is one function, `preflight`, whose order is written once. The behaviour of `apply` does not change.

## Decisions already made

- Why: the tasks `apply`: put each issue in its own project (T-PROJ), `apply --marks` (T-MARKS), `apply` writes only to allowed owners (T-OWNERS), `apply --max-create` (T-BUDGET), `apply --journal` (T-JOURNAL), `apply --result` (T-APPLIED), `apply --marks` verifies a signed receipt (T-RECEIPT) and `apply` resumes only from markers it wrote (T-RESUME) each add a field to `apply::Options`, edit six struct literals (`crates/taskrock/src/lib.rs` line 45, `crates/taskrock/src/apply/tests.rs` lines 51 and 59, `crates/taskrock/tests/sandbox_apply.rs` lines 111, 190 and 261), add a clap flag to `Command::Apply` and insert a gate at a different line of `create_issues`. Eight parallel pull requests on one struct and one function conflict, and the order of the gates (owners, marks plan, configs, receipt, listing, marks issues) is otherwise spread over eight task texts.
- `crates/taskrock/src/apply.rs`: `impl Default for Options` with `dry_run: false`, `pause: Duration::from_secs(1)`, `poll: Duration::from_secs(5)` (the values `lib.rs` uses today). Every literal of `Options` outside `lib.rs` becomes `Options { dry_run: ..., pause: Duration::ZERO, poll: Duration::ZERO, ..Options::default() }`, so a task that adds a field to `Options` edits no literal.
- `crates/taskrock/src/cli.rs`: `Command::Apply` becomes `Apply(ApplyArgs)` with `#[derive(Debug, clap::Args)] pub struct ApplyArgs { pub draft: PathBuf, pub dry_run: bool }` (same attributes, same help text). `crates/taskrock/src/apply.rs`: `impl From<&ApplyArgs> for Options`. `lib.rs` builds the options with `Options::from(args)`; a later task adds its flag to `ApplyArgs` and one line to `From`.
- `crates/taskrock/src/apply/preflight.rs` (declared `mod preflight;`, tests in `apply/preflight/tests.rs`): `pub(super) struct Ready { pub draft: Draft, pub field_ids: ..., pub found: BTreeMap<String, Created>, pub linked: ... }` and `pub(super) fn preflight(draft: &Draft, options: &Options, gh: &dyn Gh) -> Result<Ready, Error>`. It holds, in this order and nothing else, everything that `create_issues` does today before its first write: read-only reads and offline checks. The order, written here once (a later task says "add one line to `preflight`, after <gate>"):
  1. `draft::parse::read` (the caller; `preflight` receives the draft).
  2. owners allowed (`apply::owners::require_allowed`, task T-OWNERS) - offline.
  3. marks plan (`apply::marks::require_plan`, task T-MARKS) - offline.
  4. configs (`ConfigSet::resolve`, task T-PROJ), then `draft::check::check` and `draft::check::require_clean`.
  5. receipt (`apply::receipt::require`, task T-RECEIPT).
  6. `status::require_triage`, `portfolio::find_portfolio`, `fields::field_ids`.
  7. `existing::find_existing` and `links::resolve` (the listing of GitHub).
  8. marks issues (`apply::marks::require_issues`, task T-MARKS, with the keys that are not on GitHub yet).
  Steps 2, 3, 5 and 8 are added by their own tasks; this task writes steps 4 (as today, with `config::load::load`), 6 and 7 and puts the numbered list of the gates in the doc comment of `preflight`, which the later task edits in the same pull request as its line.
- `create_issues` becomes `draft::parse::read`, `preflight`, then `execute(gh, ready, options)`: the milestone creation (`milestones::milestone_numbers` makes the only write of the old preflight, so it moves into `execute` and runs after the last gate), the creation loop and the sleep. `create_issues` and `run` keep their public signatures, so `crates/taskrock/tests/sandbox_apply.rs` and every caller work unchanged. Every function stays under 80 lines and `apply.rs` under 400.
- Tests: `crates/taskrock/src/apply/preflight/tests.rs`: `preflight_reads_in_the_documented_order` (a dry run of `draft-good` with `FakeGh`: the sequence of `FakeGh::calls()` is the config of the owner, then the issue fields, then the listing of each repository, then the milestones, and no call is a `POST`, `PATCH` or `PUT`; a later task adds its own reads to the expected list in the same test, which is the place that fails when a gate moves) and `execute_makes_the_first_write_after_preflight` (the first `POST` of a real run comes after the last listing call). Every existing test of `apply` stays as it is, apart from the three files whose literals change.
- Docs: `docs/structure.md`: the `apply` row (children `preflight`). `CHANGELOG.md`, heading `## 0.6.0`: no bullet (no behaviour change).

## Steps

1. Write the two failing tests.
2. Add `impl Default for Options` and change the six literals to `..Options::default()`.
3. Add `ApplyArgs` and `impl From<&ApplyArgs> for Options`; change `Command::Apply` and `lib.rs`.
4. Add `preflight.rs` and move the reads of `create_issues` into it; add `execute`.
5. Edit `docs/structure.md`.
6. Run the Done when commands.
7. List in the pull request each mutation and the test it turned red: move the milestone creation before the listing; read the issue fields before the config.

## Done when

- [ ] `cargo nextest run -p taskrock --locked -E 'test(preflight_reads_in_the_documented_order) | test(execute_makes_the_first_write_after_preflight)'` exits 0 and its summary line has `2 tests run` and no `failed`
- [ ] `git grep -c '\.\.Options::default()' -- crates/taskrock/src/apply/tests.rs crates/taskrock/tests/sandbox_apply.rs` prints `crates/taskrock/src/apply/tests.rs:2` and `crates/taskrock/tests/sandbox_apply.rs:3`
- [ ] `git grep -n 'Options::from' -- crates/taskrock/src/lib.rs` prints one line, and `git grep -n 'apply::Options {' -- crates/taskrock/src/lib.rs` exits 1
- [ ] `git diff --name-only origin/main...HEAD -- 'crates/**/tests.rs' 'crates/taskrock/tests' | LC_ALL=C sort` prints exactly `crates/taskrock/src/apply/preflight/tests.rs`, `crates/taskrock/src/apply/tests.rs` and `crates/taskrock/tests/sandbox_apply.rs` (no other test file changed: nothing about the behaviour changed)
- [ ] `cargo nextest run -p taskrock --locked` exits 0 and its summary line has no `failed`
- [ ] `cargo nextest run -p taskrock --locked -E 'binary(layout)'` exits 0
- [ ] `mise run check` exits 0

## Out of scope

- Any new flag, gate or rule: each belongs to its own task, which adds one line.
- Changing what `apply` writes, its order of writes or its output.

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
