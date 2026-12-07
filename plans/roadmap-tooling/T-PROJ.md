+++
key = "T-PROJ"
title = "`apply`: put each issue in its own project and check it against its owner's config"
type = "Task"
parent = "E-DRAFT"
blocked_by = ["T-CFGCHK"]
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

`taskrock apply` adds each issue to the project of that issue, sets its Status in that project, and checks each issue against the config of the owner of its repository. A task in `tailrocks/*` blocked by a task in `ChainArgos/*` is applied in one run. `--dry-run` prints `would add <key> to <project url>` for each issue that is added by `apply` itself.

## Decisions already made

- `crates/taskrock/src/apply.rs`: `Options` gets `pub configs: Vec<ConfigArg>`. Update every literal of `Options`: `crates/taskrock/src/lib.rs`, `apply/tests.rs` (`options`, `dry_options`) and `crates/taskrock/tests/sandbox_apply.rs`. `create_issues` builds the set with the new `ConfigSet::resolve(gh, args, draft)` and calls `draft::check::check(&draft, &set)`.
- `crates/taskrock/src/config/set.rs`: `pub fn resolve(gh: &dyn Gh, args: &[ConfigArg], draft: &Draft) -> Result<ConfigSet, Error>`. With a bare argument it returns `Single` of that file. Otherwise it returns `PerOwner` with one entry for each distinct owner (ignoring case) of the repos of the draft's issues and of the plan: the file of `--config <owner>=<file>` when given, else `config::load::load(gh, owner)`. The plan's owner is always in the set.
- `crates/taskrock/src/cli.rs`, `Command::Apply`: `config: Vec<ConfigArg>`, same attribute as in `check`. `lib.rs` passes it to `Options`.
- `crates/taskrock/src/apply/project.rs`, `add_to_project`: group the draft's issues by `draft.project_of(issue)` in a `BTreeMap<ProjectLink, Vec<&DraftIssue>>` (ordered by first use is not needed). For each project run the existing algorithm on its issues, with `project_items(gh, &project)`. An issue counts as "parentless" for a project when it has no draft parent, or when the project of its draft parent is another project (GitHub adds a sub-issue only to the project of its parent). Dry run prints `would add <key> to <project url>` for each such issue (the old text was `would add <key> to project`).
- `crates/taskrock/src/apply/status.rs`: `require_triage` and `set_statuses` take the project of each issue: group the reported issues by project and call `status_field`, `project_items` and `set_status` for each project with that project's link. `portfolio.rs` is not changed: the initiatives go to the portfolio of the plan's owner.
- `blockers.rs` already links every blocker through the map `found`, across repos and organizations; it is not changed. A test proves it.
- Tests:
  - `crates/taskrock/src/apply/project/projects_tests.rs` (declared in `project.rs`, listed in `docs/structure.md`): with the fixture `draft-orgs`, a dry run prints `would add I1 to https://github.com/orgs/tailrocks/projects/7`, `would add T2 to https://github.com/orgs/ChainArgos/projects/8` and no line for `T1` or `E1` (their parent is in the same project); a real run with `FakeGh` posts to `orgs/ChainArgos/projectsV2/8/items` for T2 and to `orgs/tailrocks/projectsV2/7/items` for I1, and never posts T2 to project 7.
  - `crates/taskrock/tests/apply_orgs.rs`: runs `taskrock::run(&Cli::parse_from([...]), &gh)` with `FakeGh` for `apply crates/taskrock/fixtures/draft-orgs --dry-run` and the flags named below. Test `dry_run_blocks_across_organizations`: with `--config tailrocks=<config-good> --config ChainArgos=<config-good>` the output has `would block T2 by T1` and the exit code is 0. Test `an_issue_is_checked_by_its_owners_config`: with `--config tailrocks=<config-good> --config ChainArgos=<config-chainargos>` the run returns `Err(Error::Check(1))` and prints `T2.md: the section ## Rollback is missing` (the fixture's T2 has no `Rollback` section and T1 passes). Give `FakeGh` the answers that the dry run reads: the listing and the milestones of both repositories, and the fields.
- Docs: `docs/setup.md`, the `apply` row: describe the per-issue project, the `--config` flag and the new dry-run line. `README.md` command table: `apply` row. `docs/structure.md`: the `apply` row and the new test file. `CHANGELOG.md`, heading `## 0.6.0`: bullets.

## Steps

1. Write the failing tests.
2. Add `ConfigSet::resolve` and the `--config` flag of `apply`; update every `Options` literal.
3. Change `project.rs`, then `status.rs`.
4. Edit the docs and `CHANGELOG.md`.
5. Run the Done when commands.
6. List in the pull request each mutation and the test it turned red: use `draft.plan.project` for every issue; skip the second project in `status.rs`.

## Done when

- [ ] `cargo nextest run -p taskrock --locked -E 'binary(apply_orgs) | test(projects_tests)'` exits 0 and its summary line has `passed` and no `failed`
- [ ] `git grep -n 'draft.plan.project' -- crates/taskrock/src/apply` exits 1 with no output
- [ ] `cargo run --locked --quiet -p taskrock -- apply --help | grep -q -- '--config'` exits 0
- [ ] `cargo nextest run -p taskrock --locked -E 'binary(layout)'` exits 0
- [ ] `mise run check` exits 0

## Out of scope

- The creation budget and the rate limit (the next epic).
- The portfolio project: it stays one project of the plan's owner.
- Running the live sandbox tests.
