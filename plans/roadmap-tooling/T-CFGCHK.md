+++
key = "T-CFGCHK"
title = "`check`: a `project` for each issue and a config for each organization"
type = "Task"
parent = "E-DRAFT"
blocked_by = ["T-JSON", "T-OPTS"]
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

An issue file may set `project`, and `taskrock check <draft> --config ChainArgos=a.toml --config tailrocks=b.toml` checks each issue against the config of the owner of its `repo`. A bare `--config <file>` keeps its meaning: one config for every issue. `check --json` prints the project of each issue.

## Decisions already made

- `crates/taskrock/src/draft/parse.rs`: `RawIssue` gets `project: Option<String>`. `DraftIssue` gets `pub project: Option<ProjectLink>`, parsed with the existing `parse_project_link`, which takes the file name as a first argument so its errors name the issue file (today it names `plan.toml`).
- `crates/taskrock/src/draft.rs`: `impl Draft { pub fn project_of<'a>(&'a self, issue: &'a DraftIssue) -> &'a ProjectLink }` returns the issue's own project, else `self.plan.project`.
- New module `crates/taskrock/src/config/set.rs` (declared in `config.rs` as `pub mod set;`):
  - `pub struct ConfigArg { pub owner: Option<String>, pub file: PathBuf }` with `impl FromStr`. The text is split at the first `=`. The left part is an owner when it is not empty and holds only ASCII letters, digits and `-`; then `owner` is `Some` and the rest is the file. Otherwise the whole text is the file and `owner` is `None`. Because clap calls `FromStr`, a bad value is a clap error.
  - `pub enum ConfigSet { Single(Config), PerOwner(BTreeMap<String, (String, Config)>) }`. The map key is the owner in ASCII lower case; the value holds the owner as it is written in the argument and its `Config`.
  - `impl ConfigSet { pub fn single(config: Config) -> Self; pub fn read(args: &[ConfigArg]) -> Result<Self, Error>; pub fn for_repo(&self, repo: &RepoName) -> Option<&Config> }`. `read` returns `Single(config::default())` for no argument, `Single(config::parse::read(file)?)` for one bare argument, and `PerOwner` for owner arguments. Mixing a bare argument with an owner argument, two bare arguments, and two arguments for one owner (ignoring case) each return `Error::Config` with the text `use one --config <file> for every issue, or one --config <owner>=<file> for each owner`.
- `crates/taskrock/src/draft/check.rs`: `check(draft: &Draft, configs: &ConfigSet) -> Vec<Finding>`. The rules `kinds` (`graph.rs`) and `sections` (`body.rs`) take `&ConfigSet` and use `configs.for_repo(&issue.repo)` for each issue. When it is `None`, the issue gets one finding `no config for owner <owner>: pass --config <owner>=<file>` (the owner as written in the repo) and the two rules skip it. `run(folder, configs)` and the callers in `apply.rs` change to match; replace `&config::default()` in tests by `&ConfigSet::single(config::default())`.
- `draft::coverage::run` drops its unused `_config` parameter.
- `crates/taskrock/src/draft/command.rs` (from the `check --json` task): `run` takes `configs: &[ConfigArg]` instead of `config_file: Option<&Path>`, and builds the set with `ConfigSet::read`. With a `path` that is a file, the first bare argument is ignored as before (the file is the config being checked).
- `crates/taskrock/src/cli.rs`, `Command::Check`: `config: Vec<ConfigArg>` with `#[arg(long, value_name = "[OWNER=]FILE")]`; the flag may be repeated.
- `crates/taskrock/src/draft/json.rs`: each issue's `project` is `draft.project_of(issue).url()`.
- New fixtures: `crates/taskrock/fixtures/config-chainargos.toml`, a copy of `config-good.toml` whose Task type lists the extra section `Rollback` in `file` and in `build`; `crates/taskrock/fixtures/draft-orgs/` with `plan.toml` (id `orgs`, repo `tailrocks/holla`, project `https://github.com/orgs/tailrocks/projects/7`), `I1.md` (Initiative, tailrocks/holla), `E1.md` (Epic, parent `I1`), `T1.md` (Task, tailrocks/holla, parent `E1`) and `T2.md` (Task, `repo = "ChainArgos/atlas"`, `project = "https://github.com/orgs/ChainArgos/projects/8"`, parent `E1`, `blocked_by = ["T1"]`, body without a `Rollback` section). Copy bodies and routing from `draft-good`.
- Tests:
  - unit tests of `ConfigArg::from_str` and `ConfigSet::read` in `crates/taskrock/src/config/set/tests.rs`: `a=f.toml` is owner `a`; `f.toml` and `./a=b/f.toml` are bare; `a/b=f` is bare; mixed forms, two bare forms and a repeated owner (`A=x`, `a=y`) are errors.
  - binary tests in `crates/taskrock/tests/check_config_set.rs`: `each_issue_is_checked_by_its_owners_config` (`check fixtures/draft-orgs --config tailrocks=fixtures/config-good.toml --config ChainArgos=fixtures/config-chainargos.toml` exits 1 and prints exactly one line, `T2.md: the section ## Rollback is missing`); `an_owner_without_a_config_is_a_finding` (only `--config tailrocks=...` exits 1 with the line `T2.md: no config for owner ChainArgos: pass --config <owner>=<file>`); `a_bare_config_applies_to_every_issue` (`--config fixtures/config-good.toml` prints `OK 4 issues`); `a_draft_ok_with_defaults_is_refused_by_its_owner_config_in_check` (`check fixtures/draft-orgs` with no `--config` prints `OK 4 issues` and exits 0, and the same folder with `--config ChainArgos=fixtures/config-chainargos.toml --config tailrocks=fixtures/config-good.toml` is refused with the `Rollback` line: the offline answer changes with the owner's config, which is why a review that checks with the built-in formats says so); `the_json_has_the_project_of_each_issue` (`--json`, T2's `project` is the ChainArgos project URL, T1's is the plan's).
- Docs: `README.md` row `check`: `--config [<owner>=]<file>` may be repeated. `docs/structure.md`: the `config` row names `set`, "A draft" names the `project` key (add `project` to the list of issue keys) and the fixtures. `CHANGELOG.md`, heading `## 0.6.0`: bullets for `project` and for `--config <owner>=<file>`.
- Findings: every finding of this task is built with a variant of `Rule` (`crates/taskrock/src/draft/check/rule.rs`, added by the task `check --json`) through the helper `at(issue, rule, message)`: the finding "no config for owner" is `Rule::NoConfig` (`no-config`). Severity error unless the text says warning. The message texts below do not change.
- `project` (the resolved value: the issue's own, else the plan's) is a field of the private struct `IssueIdentity` of `draft/json.rs` (the hashed struct of the task `check --json`), so an edit of it changes the hash of that issue. Add a test in `draft/json/hash_tests.rs` that proves it.

## Steps

1. Create the fixtures.
2. Write the failing tests.
3. Add `project` to the parser and `Draft::project_of`.
4. Add `config/set.rs`.
5. Change `check`, its rules and its callers, then `command.rs`, `cli.rs`, `json.rs`.
6. Edit `README.md`, `docs/structure.md` and `CHANGELOG.md`.
7. Run the Done when commands.
8. List in the pull request each mutation and the test it turned red: use the plan owner's config for every issue; accept mixed forms.

## Done when

- [ ] `cargo run --locked --quiet -p taskrock -- check crates/taskrock/fixtures/draft-orgs --config tailrocks=crates/taskrock/fixtures/config-good.toml --config ChainArgos=crates/taskrock/fixtures/config-chainargos.toml` prints `T2.md: the section ## Rollback is missing` and exits 1
- [ ] `cargo run --locked --quiet -p taskrock -- check crates/taskrock/fixtures/draft-orgs --config tailrocks=crates/taskrock/fixtures/config-good.toml` prints `T2.md: no config for owner ChainArgos: pass --config <owner>=<file>` and exits 1
- [ ] `cargo run --locked --quiet -p taskrock -- check crates/taskrock/fixtures/draft-orgs --config crates/taskrock/fixtures/config-good.toml` prints `OK 4 issues` and exits 0
- [ ] `cargo nextest run -p taskrock --locked -E 'binary(check_config_set) | test(config::set)'` exits 0 and its summary line has `5 tests run` for the binary and no `failed`
- [ ] `cargo run --locked --quiet -p taskrock -- check crates/taskrock/fixtures/draft-good --json | diff - crates/taskrock/fixtures/draft-json/expected.json` exits 0 with no output (the contract fixture did not change)
- [ ] `mise run check` exits 0

## Out of scope

- `apply` (the next task). It keeps checking against the config of the plan's owner until then.
- A rule that the project owner matches the repository owner.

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
