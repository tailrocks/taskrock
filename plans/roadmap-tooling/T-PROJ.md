+++
key = "T-PROJ"
title = "`apply`: put each issue in its own project and check it against its owner's config"
type = "Task"
parent = "E-DRAFT"
blocked_by = ["T-CFGCHK", "T-OPTS", "T-REPO2"]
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

`taskrock apply` adds each issue to the project of that issue, sets its Status in that project, checks each issue against the config of the owner of its repository, and writes its routing and size fields with the issue-field ids of that owner (the ids are organization-scoped). A task in `tailrocks/*` blocked by a task in `ChainArgos/*` is applied in one run. `--dry-run` prints `would add <key> to <project url>` for each issue that is added by `apply` itself.

## Decisions already made

- `crates/taskrock/src/apply.rs`: `Options` gets `pub configs: Vec<ConfigArg>` and `Default` gives an empty list; no literal changes (they take `..Options::default()` since the task T-OPTS). `apply::preflight` (`crates/taskrock/src/apply/preflight.rs`, step 4 of the order documented there) builds the set with the new `ConfigSet::resolve(gh, args, draft)` and calls `draft::check::check(&draft, &set)`; add one line there and extend `preflight_reads_in_the_documented_order`.
- A `--config` file never supplies the `[apply]` table of an owner (`require_receipt`, `signers`): the task `apply --marks` verifies a signed receipt reads it from GitHub only and refuses a file whose table differs.
- `crates/taskrock/src/config/set.rs`: `pub fn resolve(gh: &dyn Gh, args: &[ConfigArg], draft: &Draft) -> Result<ConfigSet, Error>` (the task `apply writes only to allowed owners` adds a `dry_run` parameter for the default deny of an owner without a config). With a bare argument it returns `Single` of that file. Otherwise it returns `PerOwner` with one entry for each distinct owner (ignoring case) of the repos of the draft's issues and of the plan: the file of `--config <owner>=<file>` when given, else `config::load::load(gh, owner)`. The plan's owner is always in the set.
- `crates/taskrock/src/cli.rs`, `ApplyArgs`: `config: Vec<ConfigArg>`, same attribute as in `check`; `impl From<&ApplyArgs> for Options` copies it.
- `crates/taskrock/src/apply/project.rs`, `add_to_project`: group the draft's issues by `draft.project_of(issue)` in a `BTreeMap<ProjectLink, Vec<&DraftIssue>>` (ordered by first use is not needed). For each project run the existing algorithm on its issues, with `project_items(gh, &project)`. An issue counts as "parentless" for a project when it has no draft parent, or when the project of its draft parent is another project (GitHub adds a sub-issue only to the project of its parent). Dry run prints `would add <key> to <project url>` for each such issue (the old text was `would add <key> to project`).
- `crates/taskrock/src/apply/status.rs`: `require_triage` and `set_statuses` take the project of each issue: group the reported issues by project and call `status_field`, `project_items` and `set_status` for each project with that project's link. `portfolio.rs` is not changed: the initiatives go to the portfolio of the plan's owner.
- Issue-field ids are per organization (`orgs/<owner>/issue-fields`), and today `crates/taskrock/src/apply.rs` reads them once for the owner of the plan (`fields::field_ids(gh, &owner)`) and `crates/taskrock/src/apply/create.rs` (`create_one`, `field_values`) uses that one map for every issue, so a draft with issues in `tailrocks/*` and `ChainArgos/*` sends one organization's ids to the other (HTTP 422 in the middle of a run, or wrong values). Fix: in `crates/taskrock/src/apply/fields.rs` add `pub(super) type FieldIds = BTreeMap<String, BTreeMap<String, u64>>` (the owner in `ascii_case_key` form, then the field name to id) and `pub(super) fn field_ids_for(gh: &dyn Gh, draft: &Draft) -> Result<FieldIds, Error>`, which calls the existing per-owner `field_ids(gh, owner)` once for each distinct owner (ignoring case) of the repos of the draft's issues and of the plan, in sorted order. `preflight` (step 6) calls it instead of the single read; `create_one` and `field_values` take `&FieldIds` and pick the map of `issue.repo`'s owner (`RepoName::owner()` once the task `Migrate the draft and apply to RepoName` has merged, else the part before `/`); an owner missing from the map is `Error::Project("no issue fields were read for <owner>")`. After this task no code reads `field_ids` for the plan owner only.
- `blockers.rs` already links every blocker through the map `found`, across repos and organizations; it is not changed. A test proves it.
- Tests:
  - `crates/taskrock/src/apply/project/projects_tests.rs` (declared in `project.rs`, listed in `docs/structure.md`): with the fixture `draft-orgs`, a dry run prints `would add I1 to https://github.com/orgs/tailrocks/projects/7`, `would add T2 to https://github.com/orgs/ChainArgos/projects/8` and no line for `T1` or `E1` (their parent is in the same project); a real run with `FakeGh` posts to `orgs/ChainArgos/projectsV2/8/items` for T2 and to `orgs/tailrocks/projectsV2/7/items` for I1, and never posts T2 to project 7.
  - `crates/taskrock/src/apply/fields/tests.rs` (declared in `fields.rs`, listed in `docs/structure.md`): `field_ids_are_read_per_owner` (`FakeGh` answers `orgs/tailrocks/issue-fields` with `Agent` 11 and `orgs/ChainArgos/issue-fields` with `Agent` 21; `field_ids_for` on `draft-orgs` returns both maps, `FakeGh::calls()` holds one read for each owner and the owners are matched ignoring case).
  - `crates/taskrock/tests/apply_orgs.rs` (four tests): `dry_run_reads_the_fields_of_both_owners` (the calls hold `orgs/tailrocks/issue-fields` and `orgs/ChainArgos/issue-fields`) and `a_post_carries_the_field_ids_of_its_owner` (a real run: the `POST` for `T2` holds `{"field_id": 21, ...}` for `Agent` and no `11`, the `POST` for `T1` holds 11). It runs `taskrock::run(&Cli::parse_from([...]), &gh)` with `FakeGh` for `apply crates/taskrock/fixtures/draft-orgs --dry-run` and the flags named below. Test `dry_run_blocks_across_organizations`: with `--config tailrocks=<config-good> --config ChainArgos=<config-good>` the output has `would block T2 by T1` and the exit code is 0. Test `an_issue_is_checked_by_its_owners_config`: with `--config tailrocks=<config-good> --config ChainArgos=<config-chainargos>` the run returns `Err(Error::Check(1))` and prints `T2.md: the section ## Rollback is missing` (the fixture's T2 has no `Rollback` section and T1 passes). Give `FakeGh` the answers that the dry run reads: the listing and the milestones of both repositories, and the fields.
- Docs: `docs/setup.md`, the `apply` row: describe the per-issue project, the `--config` flag and the new dry-run line. `README.md` command table: `apply` row. `docs/structure.md`: the `apply` row and the new test file. `CHANGELOG.md`, heading `## 0.6.0`: bullets.

## Steps

1. Write the failing tests.
2. Add `ConfigSet::resolve` and the `--config` flag of `apply`, and its line in `preflight`.
3. Add `FieldIds` and `field_ids_for` and change `create.rs`; change `project.rs`, then `status.rs`.
4. Edit the docs and `CHANGELOG.md`.
5. Run the Done when commands.
6. List in the pull request each mutation and the test it turned red: use `draft.plan.project` for every issue; skip the second project in `status.rs`.

## Done when

- [ ] `cargo nextest run -p taskrock --locked -E 'binary(apply_orgs) | test(projects_tests) | test(field_ids_are_read_per_owner)'` exits 0 and its summary line has `passed` and no `failed`
- [ ] `git grep -n 'draft.plan.project' -- crates/taskrock/src/apply` exits 1 with no output
- [ ] `git grep -nE 'field_ids\(gh, &(owner|plan_owner)' -- crates/taskrock/src/apply.rs crates/taskrock/src/apply/preflight.rs` exits 1 with no output (no single-owner read of the issue fields is left; `field_ids_for` is the only caller of `field_ids`)
- [ ] `cargo run --locked --quiet -p taskrock -- apply --help | grep -q -- '--config'` exits 0
- [ ] `cargo nextest run -p taskrock --locked -E 'binary(layout)'` exits 0
- [ ] `mise run check` exits 0

## Out of scope

- The creation budget and the rate limit (the next epic).
- The portfolio project: it stays one project of the plan's owner.
- Running the live sandbox tests.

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
