+++
key = "T-OWNER"
title = "`check` refuses an owner spelled in two ways"
type = "Task"
parent = "E-RULES"
blocked_by = ["T-CFGCHK", "T-SIZE", "T-NEST", "T-EMBED", "T-BUILDS", "T-DEAD"]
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

`taskrock check` refuses an issue whose `repo` spells the owner differently from the config argument `--config <owner>=<file>` or from the first issue of the draft that spells it. One spelling is then written into every issue and every link that `apply` makes.

## Decisions already made

- New file `crates/taskrock/src/draft/check/owners.rs` with `pub(super) fn owners(draft: &Draft, configs: &ConfigSet, out: &mut Vec<Finding>)`, called from `check` after `paths`.
- The canonical spelling of an owner (compared ignoring ASCII case): `configs.spelling(owner)` when it is `Some` (the owner as written in `--config <owner>=<file>`); otherwise the spelling of `draft.plan.repo`, else of the first issue in file order that has the owner.
- A finding for each issue (the plan's `repo` is a source, never a finding) whose `repo.owner()` differs from the canonical spelling in more than the name:
  - with a config spelling: `repo <as written>: write <canonical owner>/<name> as in the config`;
  - otherwise: `repo <as written>: write <canonical owner>/<name> as in <file>` where `<file>` is `plan.toml` or the file of the first issue.
- Tests, binary, in `crates/taskrock/tests/check_owners.rs`, with drafts in a `Scratch` folder (copy bodies and routing from `fixtures/draft-orgs`, which the `check` config task added): `two_spellings_without_a_config_name_the_first_file` (`T1` is `ChainArgos/atlas`, `T2` is `chainargos/atlas`: `T2.md: repo chainargos/atlas: write ChainArgos/atlas as in T1.md`); `the_config_spelling_wins` (`--config chainargos=<file>` and `T2` is `ChainArgos/atlas`: `T2.md: repo ChainArgos/atlas: write chainargos/atlas as in the config`; the order of the issues does not matter); `one_spelling_passes`; `the_plan_repo_sets_the_spelling` (the plan's `repo` is `tailrocks/holla` and an issue is `Tailrocks/holla`: a finding for the issue).
- Docs: `docs/structure.md`, `draft` row: the rule and `draft::check::owners::owners`. `CHANGELOG.md`, heading `## 0.6.0` (add it above `## 0.5.3` when missing): a bullet.
- Findings: every finding of this task is built with a variant of `Rule` (`crates/taskrock/src/draft/check/rule.rs`, added by the task `check --json`) through the helper `at(issue, rule, message)`: `Rule::OwnerSpelling` (`owner-spelling`). Severity error unless the text says warning. The message texts below do not change.
- Parallel work: other tasks of the initiative run at the same time and edit `draft/check.rs`, `docs/structure.md` and the `CHANGELOG.md` heading. The pull request that merges second rebases and keeps both sides; the layout test must stay green.

## Steps

1. Write the failing tests.
2. Write `owners.rs` and call it from `check`.
3. Edit `docs/structure.md` and `CHANGELOG.md`.
4. Run the Done when commands.
5. List in the pull request each mutation and the test it turned red: compare ignoring case; prefer the first issue over the config; report the plan's own `repo`.

## Done when

- [ ] `cargo nextest run -p taskrock --locked -E 'binary(check_owners)'` exits 0 and its summary line has `4 tests run` and no `failed`
- [ ] `cargo run --locked --quiet -p taskrock -- check crates/taskrock/fixtures/draft-good` prints `OK 4 issues` and exits 0
- [ ] `cargo nextest run -p taskrock --locked -E 'binary(layout)'` exits 0
- [ ] `mise run check` exits 0

## Out of scope

- The owner inside `parent` and `blocked_by` links.
- Rewriting the spelling in the files.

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
