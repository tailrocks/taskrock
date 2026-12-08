+++
key = "T-CFGPULL"
title = "`taskrock config pull`: save the taskrock.toml of an organization next to a draft"
type = "Task"
parent = "E-DRAFT"
blocked_by = ["T-CFGCHK", "T-PROJ", "T-OWNERS", "T-MARKS", "T-BUDGET"]
milestone = "v0.6.0"
agent = "tailrocks-systems-engineer"
runtime = "claude"
model = "claude-sonnet-5-5"
effort = "medium"
review_agent = "tailrocks-code-reviewer"
review_runtime = "codex"
review_model = "gpt-6.2-sol"
review_effort = "medium"
+++
## Outcome

`taskrock config pull <owner> <dir>` writes the `taskrock.toml` of `<owner>/.github` to `<dir>/<owner>.toml`. A draft that spans organizations then checks offline against the same formats that `apply` will use: `taskrock check <draft> --config ChainArgos=<dir>/ChainArgos.toml --config tailrocks=<dir>/tailrocks.toml`, and the review app reads the folder `<draft>/_shared/configs/` by default. Without the pull a draft is checked with the built-in formats, finds no problem, and `apply` refuses it after the owner approved it.

## Decisions already made

- `crates/taskrock/src/config/load.rs`: the private `fetch(gh, owner) -> Result<Option<String>, Error>` becomes `pub fn raw(gh: &dyn Gh, owner: &str) -> Result<Option<String>, Error>`; `load` and `load_required` call it. No other change there.
- New file `crates/taskrock/src/config/pull.rs` (declared in `config.rs` as `pub mod pull;`, tests in `config/pull/tests.rs`) with `pub fn run(gh: &dyn Gh, owner: &str, dir: &Path) -> Result<String, Error>`:
  - the owner must parse as the owner of a `RepoName` (`"<owner>/.github".parse::<RepoName>()`), so `../x`, an empty name, a `/` or a name over 39 characters is `Error::Link` and nothing is read or written;
  - it reads the file through `raw` (a read-only `GET repos/<owner>/.github/contents/taskrock.toml`); `None` writes nothing and returns `<owner>: no taskrock.toml in <owner>/.github; the built-in formats apply` (exit 0);
  - a file that does not parse (`config::parse::parse`) or breaks a rule (`config::check::check`) is the error that `load` gives, and nothing is written;
  - otherwise it creates `dir` (`create_dir_all`), writes `<dir>/<owner>.toml` through a temporary file in the same folder and a rename, and returns `wrote <path> sha256:<64 hex>` (the SHA-256 of the file bytes, with `sha2`, which the task `check --json` adds).
- `crates/taskrock/src/cli.rs`: `Command::Config { command: ConfigCommand }` with `#[derive(Debug, Subcommand)] pub enum ConfigCommand { Pull { owner: String, dir: PathBuf } }`; `lib.rs` dispatches it with one arm and stays at most 150 lines.
- Tests, in `crates/taskrock/src/config/pull/tests.rs` with `FakeGh` and `taskrock::scratch::Scratch`: `pull_writes_the_file_next_to_the_draft` (the file equals the answer, the returned line holds its hash); `a_missing_file_writes_nothing` (404: no file, no folder); `a_bad_file_is_not_written` (a config with an unknown table: the error of `load`, no file); `an_owner_that_is_a_path_is_refused` (`../x` and `a/b`: `Error::Link`, `FakeGh::calls()` is empty); `a_second_pull_replaces_the_file_and_leaves_no_temporary_file`. Binary test in `crates/taskrock/tests/config_pull.rs`: `config_pull_is_listed_in_help` (`taskrock config --help` lists `pull`) and `a_wrong_argument_exits_2` (`taskrock config pull` with no owner).
- Docs: `README.md` command table, a row `config pull`; `docs/setup.md`, a short paragraph "Check a draft against the real configs" naming the three commands; `docs/structure.md`: the `config` row (child `pull`). `CHANGELOG.md`, heading `## 0.6.0` (add it above `## 0.5.3` when missing): a bullet. The pull request that merges second rebases and keeps both bullets.
- Findings: this task adds no check rule.

## Steps

1. Write the failing tests.
2. Rename `fetch` to `raw` and add `config/pull.rs`.
3. Add `ConfigCommand` and the arm in `lib.rs`.
4. Edit the docs and `CHANGELOG.md`.
5. Run the Done when commands.
6. List in the pull request each mutation and the test it turned red: write the file before it is checked; accept a path as the owner; write a file for a 404.

## Done when

- [ ] `cargo nextest run -p taskrock --locked -E 'test(config::pull) | binary(config_pull)'` exits 0 and its summary line has `7 tests run` and no `failed`
- [ ] `cargo run --locked --quiet -p taskrock -- config pull ../x /tmp/pull-test` exits 1, and `test ! -e /tmp/pull-test` exits 0
- [ ] `cargo run --locked --quiet -p taskrock -- config --help | grep -c pull` prints `1`
- [ ] `test "$(wc -l < crates/taskrock/src/lib.rs)" -le 150` exits 0
- [ ] `cargo nextest run -p taskrock --locked -E 'binary(layout)'` exits 0
- [ ] `mise run check` exits 0

## Out of scope

- Pushing a config to GitHub (`setup` does that).
- Choosing which owners to pull: the person or the review app lists them from `plan.summary.owners` of `check --json`.
- Reading `_shared/configs/` inside the core: only the review app does, and passes each file with `--config`.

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
