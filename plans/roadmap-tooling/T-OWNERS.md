+++
key = "T-OWNERS"
title = "`apply` writes only to allowed owners and prints what it will write"
type = "Task"
parent = "E-GATE"
blocked_by = ["T-PROJ", "T-REPO2"]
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

`taskrock apply` refuses, before it reads any configuration or calls GitHub, a draft that writes to an owner other than the owner of the `repo` of `plan.toml`, unless the command names that owner with `--allow-owner`. It prints the summary of what it will write (owner, repositories, issue counts, projects), and `check --json` prints the same summary, so a reviewer and a signed receipt can name it. An agent that writes a draft naming `evil-org/x` cannot make the ambient token write there.

## Decisions already made

- Why: `apply` uses the token of whoever runs it, and a draft is written by an agent. Today a repository of any owner in a draft is written, and its `.github/taskrock.toml` is read. The allowlist is the set of owners the person who runs `apply` named, plus the owner of the plan.
- New module `crates/taskrock/src/draft/summary.rs` (declared in `draft.rs` as `pub mod summary;`) with `pub struct Summary { pub owners: Vec<OwnerSummary> }`, `pub struct OwnerSummary { pub owner: String, pub repos: Vec<RepoCount>, pub projects: Vec<String> }`, `pub struct RepoCount { pub repo: String, pub create: u32 }` and `pub fn summarize(draft: &Draft) -> Summary`. It is pure and offline. Owners are grouped ignoring ASCII case through `RepoName`, and written as the first issue spells them; owners, repositories and projects are sorted ignoring ASCII case; `create` counts the issues of the draft in that repository; `projects` lists `draft.project_of(issue).url()` of those issues.
- `check --json` gets `plan.summary`: the same structure, `owners` as an array of `{owner, repos: [{repo, create}], projects}`. It is printed after `digest`; no schema number change. Regenerate `crates/taskrock/fixtures/draft-json/expected.json`.
- `crates/taskrock/src/cli.rs`, `Command::Apply`: `#[arg(long = "allow-owner", value_name = "OWNER")] allow_owner: Vec<String>`. `Options` gets `pub allow_owners: Vec<String>`; update every literal.
- New function `apply::owners::require_allowed(draft: &Draft, allowed: &[String]) -> Result<(), Error>` in `crates/taskrock/src/apply/owners.rs`. It is the first call of `create_issues` after `draft::parse::read`, before the configs (`ConfigSet::resolve`) are read. The allowed set is the owner of `draft.plan.repo` plus `allowed`, compared ignoring ASCII case. Any other owner of an issue gives `Error::Refused("the plan writes to <owner>, which is not the owner of plan.toml's repo <repo>. Run apply with --allow-owner <owner> only when the owner of the plan confirmed it")` listing every such owner once, in sorted order.
- `apply` prints the summary first, in both modes, as the lines `owner <owner>: <n> issues in <r> repos`, `repo <repo>: <n> issues` and `project <url>: <n> issues`.
- Tests: `crates/taskrock/tests/apply_owners.rs` with `FakeGh`: `the_plan_owner_is_allowed`; `a_foreign_owner_is_refused_before_any_call` (a copy of `fixtures/draft-orgs` with `T2` in `ChainArgos/atlas`: `Err(Error::Refused)` and `FakeGh::calls()` is empty, so no config of `ChainArgos` was read); `allow_owner_lets_it_through` (`--allow-owner chainargos` matches `ChainArgos` ignoring case); `two_foreign_owners_are_listed_once_each`; `the_summary_lines_are_printed_in_a_dry_run`. Binary test in `crates/taskrock/tests/check_json.rs`: `the_json_has_the_summary` (`plan.summary.owners[0].repos[0].create` equals the number of issues of the fixture in that repository).
- Docs: `docs/setup.md` (`apply`: the flag and the refusal), `docs/structure.md` (`apply` row, child `owners`; `draft` row, child `summary`), `README.md`, `CHANGELOG.md` heading `## 0.6.0`. Name `apply::owners::require_allowed` as the function that enforces the rule.

## Steps

1. Write the failing tests.
2. Add `summary.rs`, the `plan.summary` key and the regenerated contract file.
3. Add `owners.rs`, the flag and the call at the top of `create_issues`.
4. Print the summary lines.
5. Edit the docs and `CHANGELOG.md`.
6. Run the Done when commands.
7. List in the pull request each mutation and the test it turned red: read the config before the check; compare owners case-sensitively; allow every owner.

## Done when

- [ ] `cargo nextest run -p taskrock --locked -E 'binary(apply_owners)'` exits 0 and its summary line has `5 tests run` and no `failed`
- [ ] `cargo run --locked --quiet -p taskrock -- check crates/taskrock/fixtures/draft-orgs --json | jq -e '[.plan.summary.owners[].owner] == ["ChainArgos", "tailrocks"]'` exits 0
- [ ] `cargo run --locked --quiet -p taskrock -- check crates/taskrock/fixtures/draft-good --json | diff - crates/taskrock/fixtures/draft-json/expected.json` exits 0 with no output
- [ ] `cargo run --locked --quiet -p taskrock -- apply --help | grep -q -- '--allow-owner'` exits 0
- [ ] `mise run check` exits 0

## Out of scope

- A list of allowed owners in a config file: the allowlist is the command line of the person who runs `apply`, and the signed receipt (a later task) names it too.
- Changing how `setup` picks owners.
