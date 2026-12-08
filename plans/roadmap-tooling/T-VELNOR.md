+++
key = "T-VELNOR"
title = "`velnor-ci`: a change under a folder that only `[[inputs]]` names selects the tests that name it"
type = "Task"
parent = "E-REVIEW"
repo = "tailrocks/velnor-new"
milestone = "v0.7.0"
agent = "tailrocks-cicd-engineer"
runtime = "claude"
model = "claude-sonnet-5-5"
effort = "high"
review_agent = "tailrocks-code-reviewer"
review_runtime = "codex"
review_model = "gpt-6.2-sol"
review_effort = "high"
+++
## Outcome

A pull request of a repository that changes only files under a folder that no Cargo package owns (here `packages/taskrock-review/**`, read by a Cargo test that shells out to `bun`) runs the tests that the repository's `[[inputs]]` rule names for that folder, and never turns the `Required` check green by selecting no test. `velnor-ci plan` proves it with a test, and `velnor-ci inputs audit` does not fail on the read.

## Decisions already made

- Why: `taskrock` runs the package checks as the Cargo test `review_package` (task `Run the package checks in the CI`), so a package-only pull request is green only if CI selects that test. `velnor-ci plan` selects tests from the changed paths and a recorded input set (`.velnor/rust-inputs.lock`); a path that belongs to no package is an `unknown path`, explained with the lines that would classify it (`crates/velnor-ci/tests/it/plan.rs`, `every_unknown_path_is_explained_once_with_lines_that_would_classify_it`). The repository rule is `[[inputs]]` with `glob` and `packages` in `.velnor/rust-ci.toml` (`crates/velnor-model/src/repo_config.rs`, `InputRule { glob, packages }`; the existing tests are `sparse_checkout_state.rs`, `io_report_sparse.rs` and `io_policy.rs`). The `taskrock` task adds `[[inputs]] glob = "packages/taskrock-review/**"` and `packages = ["taskrock"]`; this task proves that velnor selects the tests for it and fixes velnor when it does not. (Unverified at planning time: whether `inputs audit` flags a read of such a folder; the first step finds out.)
- Files of `tailrocks/velnor-new` (exact names are found in step 1; these are the places to look): `crates/velnor-ci/tests/it/plan.rs` and `crates/velnor-ci/tests/it/io_report_sparse.rs` for the planning tests, `crates/velnor-ci/src/plan*` for the selection, `crates/velnor-ci/src/audit*` for `inputs audit`.
- New test file `crates/velnor-ci/tests/it/inputs_non_cargo_folder.rs` (declared in `crates/velnor-ci/tests/it/main.rs` or the module list that the other `it` files use): `a_change_under_an_inputs_folder_selects_its_packages` (config `[[inputs]] glob = "packages/app/**" packages = ["a"]`, changed path `packages/app/src/x.ts`: package `a` is selected with `SelectionReason::Changed`), `a_change_under_an_unlisted_folder_is_an_unknown_path_and_not_a_green_skip` (the same change with no rule: the plan reports the unknown path and selects everything, or fails; it never selects nothing), and `inputs_audit_accepts_a_declared_folder_read` (a test that reads a file under the declared folder passes `inputs audit` when the rule exists, and fails it when the rule is missing).
- When step 1 shows that all three already hold, the pull request adds only the test file; when one does not, it fixes the code that selects or audits, with the failing test first.
- Docs: the section of `docs/` that documents `[[inputs]]` (find it with `git grep -n '\[\[inputs\]\]' docs`) gets one example with a non-Cargo folder.

## Steps

1. Read `crates/velnor-ci/tests/it/plan.rs` and `io_report_sparse.rs`, and write the three tests.
2. Run them; fix the planner or the audit where one fails.
3. Add the docs example.
4. Run the Done when commands.

## Done when

- [ ] `cargo nextest run -p velnor-ci --locked -E 'binary(it) & test(inputs_non_cargo_folder)'` exits 0 and its summary line has `3 tests run` and no `failed`
- [ ] `git diff --name-only origin/main...HEAD | grep -c 'inputs_non_cargo_folder.rs'` prints `1`
- [ ] `mise run check` exits 0

## Out of scope

- Editing `.velnor/rust-ci.toml` of `tailrocks/taskrock` (the task `Run the package checks in the CI` does).
- Running Bun inside velnor.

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
