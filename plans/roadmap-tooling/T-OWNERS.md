+++
key = "T-OWNERS"
title = "`apply` writes only to allowed owners and prints what it will write"
type = "Task"
parent = "E-GATE"
blocked_by = ["T-PROJ", "T-REPO2", "T-OPTS"]
milestone = "v0.6.0"
agent = "tailrocks-systems-engineer"
runtime = "claude"
model = "claude-sonnet-5-5"
effort = "high"
review_agent = "tailrocks-security-reviewer"
review_runtime = "codex"
review_model = "gpt-6.2-sol"
review_effort = "high"
+++
## Outcome

`taskrock apply` refuses, before it reads any configuration or calls GitHub, a draft that writes to an owner that the command did not name with `--allow-owner`. A dry run needs no flag for the owner of the `repo` of `plan.toml`; a real run has no default: every owner it writes to, the plan's owner included, must be named. It prints the summary of what it will write (owner, repositories, issue counts, projects), and `check --json` prints the same summary, so a reviewer and a signed receipt can name it. A draft that an agent retargets to `evil-org/x` is refused unless the command line names `evil-org`, and the plan file never supplies the default. This stops a mistake and a retargeted plan; it does not stop a caller who types the flag, which is the job of the apply credential (task `Create the apply credential`).

## Decisions already made

- Why: `apply` uses the token of whoever runs it, and a draft is written by an agent. Today a repository of any owner in a draft is written, and its `.github/taskrock.toml` is read. The allowlist is the set of owners the person who runs `apply` named, plus the owner of the plan.
- New module `crates/taskrock/src/draft/summary.rs` (declared in `draft.rs` as `pub mod summary;`) with `pub struct Summary { pub owners: Vec<OwnerSummary> }`, `pub struct OwnerSummary { pub owner: String, pub repos: Vec<RepoCount>, pub projects: Vec<String> }`, `pub struct RepoCount { pub repo: String, pub create: u32 }` and `pub fn summarize(draft: &Draft) -> Summary`. It is pure and offline. Owners are grouped ignoring ASCII case through `RepoName`, and written as the first issue spells them; owners, repositories and projects are sorted ignoring ASCII case; `create` counts the issues of the draft in that repository; `projects` lists `draft.project_of(issue).url()` of those issues.
- `check --json` gets `plan.summary`: the same structure, `owners` as an array of `{owner, repos: [{repo, create}], projects}`, and `configs`, an array of `{owner, config}` with the owner as written and `config` the text `default` when that owner was checked with the built-in formats (no `--config` for it) or `sha256:<64 hex>` of the file given with `--config <owner>=<file>` (`ConfigSet::labels(&self, owners: &[String]) -> Vec<(String, String)>` of `crates/taskrock/src/config/set.rs`; the hash is made when `ConfigSet::read` reads the file). `configs` is not part of `apply`'s summary lines and not signed by the receipt, which signs `owners` only: it tells a reader which formats this offline check used, because `apply` checks with each owner's remote config. It is printed after `algorithms`; no schema number change. Regenerate `crates/taskrock/fixtures/draft-json/expected.json`.
- `crates/taskrock/src/cli.rs`, `ApplyArgs`: `#[arg(long = "allow-owner", value_name = "OWNER")] allow_owner: Vec<String>`. `Options` gets `pub allow_owners: Vec<String>` (`Default` gives an empty list, `ApplyArgs` and `From<&ApplyArgs>` of the task T-OPTS carry it; no literal changes).
- New function `apply::owners::require_allowed(draft: &Draft, allowed: &[String]) -> Result<(), Error>` in `crates/taskrock/src/apply/owners.rs`. It is step 2 of `apply::preflight` (`crates/taskrock/src/apply/preflight.rs`: right after the draft is read, before the configs (`ConfigSet::resolve`) are read); add that one line and extend `preflight_reads_in_the_documented_order` (a refusal makes no call). In a dry run the allowed set is the owner of `draft.plan.repo` plus `allowed`; in a real run it is `allowed` alone (no default, and never a value read from `plan.toml`); owners are compared ignoring ASCII case. A real run with an owner the flags do not name gives `Error::Refused("apply writes to <owners>: name each with --allow-owner <owner>")`, which lists every such owner once, in sorted order, and the plan's own owner is listed too. Any other owner of an issue gives `Error::Refused("the plan writes to <owner>, which is not the owner of plan.toml's repo <repo>. Run apply with --allow-owner <owner> only when the owner of the plan confirmed it")` listing every such owner once, in sorted order.
- In a real run an owner with no `.github/taskrock.toml` is refused: `ConfigSet::resolve` (task `apply: put each issue in its own project`) takes `dry_run` and calls `config::load::load_required` for each owner, so an owner that has no config of its own is default deny (`Error::Refused("<owner> has no .github/taskrock.toml: taskrock does not write to an owner without one")`); a dry run keeps `config::load::load` and its built-in default.
- `apply` prints the summary first, in both modes, as the lines `owner <owner>: <n> issues in <r> repos`, `repo <repo>: <n> issues` and `project <url>: <n> issues`.
- Tests: `crates/taskrock/tests/apply_owners.rs` with `FakeGh`: `allow_owner_is_required` (a real run of `draft-good` with no `--allow-owner`: `Error::Refused` naming the plan owner, `FakeGh::calls()` empty); `an_owner_without_a_config_is_refused_in_a_real_run` (`--allow-owner tailrocks` and a 404 for `.github/taskrock.toml`: `Error::Refused`, no write; the same in a dry run goes on); `the_plan_owner_is_allowed_in_a_dry_run`; `a_foreign_owner_is_refused_before_any_call` (a copy of `fixtures/draft-orgs` with `T2` in `ChainArgos/atlas`: `Err(Error::Refused)` and `FakeGh::calls()` is empty, so no config of `ChainArgos` was read); `allow_owner_lets_it_through` (`--allow-owner chainargos` matches `ChainArgos` ignoring case; a real run names both owners of `draft-orgs`); `two_foreign_owners_are_listed_once_each`; `the_summary_lines_are_printed_in_a_dry_run`. Binary tests in `crates/taskrock/tests/check_json.rs`: `the_json_has_the_summary` (`plan.summary.owners[0].repos[0].create` equals the number of issues of the fixture in that repository) and `the_summary_names_the_config_each_owner_was_checked_with` (`check fixtures/draft-orgs --json` prints `default` for both owners; with `--config ChainArgos=fixtures/config-chainargos.toml --config tailrocks=fixtures/config-good.toml` it prints a `sha256:` value for each and the two differ).
- Docs: `docs/setup.md` (`apply`: the flag and the refusal), `docs/structure.md` (`apply` row, child `owners`; `draft` row, child `summary`), `README.md`, `CHANGELOG.md` heading `## 0.6.0`. Name `apply::owners::require_allowed` as the function that enforces the rule.

## Steps

1. Write the failing tests.
2. Add `summary.rs`, the `plan.summary` key and the regenerated contract file.
3. Add `owners.rs`, the flag and the line of `preflight`.
4. Print the summary lines.
5. Edit the docs and `CHANGELOG.md`.
6. Run the Done when commands.
7. List in the pull request each mutation and the test it turned red: read the config before the check; compare owners case-sensitively; allow every owner.

## Done when

- [ ] `cargo nextest run -p taskrock --locked -E 'binary(apply_owners) | test(the_summary_names_the_config_each_owner_was_checked_with)'` exits 0 and its summary line has `8 tests run` and no `failed`
- [ ] `cargo run --locked --quiet -p taskrock -- check crates/taskrock/fixtures/draft-orgs --json | jq -e '[.plan.summary.owners[].owner] == ["ChainArgos", "tailrocks"]'` exits 0
- [ ] `cargo run --locked --quiet -p taskrock -- check crates/taskrock/fixtures/draft-good --json | diff - crates/taskrock/fixtures/draft-json/expected.json` exits 0 with no output
- [ ] `cargo run --locked --quiet -p taskrock -- apply --help | grep -q -- '--allow-owner'` exits 0
- [ ] `mise run check` exits 0

## Out of scope

- A list of allowed owners in a config file or in `plan.toml`: the allowlist is the command line of the person who runs `apply`, and the signed receipt (a later task) names it too.
- Changing how `setup` picks owners.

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
