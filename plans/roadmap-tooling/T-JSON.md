+++
key = "T-JSON"
title = "`check --json`: print the parsed draft with a SHA-256 for each issue"
type = "Task"
parent = "E-DRAFT"
blocked_by = ["T-REPO3"]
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

`taskrock check <draft folder> --json` prints one JSON document with the plan, every issue with its sections and its content hash, and the findings. A draft with findings exits 1 and the document says `"ok": false`. The hash of an issue changes when, and only when, its front matter or its body changes.

## Decisions already made

- The schema, version 1. Keys are in this order; `null` is written for an absent optional value; arrays keep file order:
  - top level: `schema` (the number `1`), `ok` (bool), `plan`, `issues`, `findings`.
  - `plan`: `id`, `repo`, `project` (the URL), `portfolio` (string or null), `milestone` (the plan-wide milestone or null), `milestones` (array of `{title, description}`, `description` null when absent).
  - each issue: `key`, `file`, `type`, `title`, `repo`, `project` (the URL of the plan's project), `parent` (the raw value or null), `blocked_by` (array of raw values), `milestone` (the issue's own, else the plan's, else null), `routing` (an object with `agent`, `runtime`, `model`, `effort`, `review_agent`, `review_runtime`, `review_model`, `review_effort`, each a string or null), `sections` (array of `{heading, body}` in body order), `hash`.
  - each finding: `file`, `key` (the key of the issue in that file, or null), `message`.
  - The text is `serde_json::to_string_pretty` followed by one newline.
- The hash: `DraftIssue` gets the field `pub front: String`, the text between the two `+++` lines as `split_issue` returns it. `DraftIssue::hash(&self) -> String` returns `sha256:` followed by the 64 lower-case hex digits of the SHA-256 of `front`, then the bytes `\n+++\n`, then `body`. Line endings are already normalized by `str::lines`.
- Dependency: `sha2`, added with `cargo add sha2 -p taskrock`; commit `Cargo.lock`. No other crate.
- New module `crates/taskrock/src/draft/json.rs` (declared in `draft.rs` as `pub mod json;`) with `pub const SCHEMA: u32 = 1;` and `pub fn render(draft: &Draft, findings: &[Finding]) -> Result<String, Error>`. The structs are private and derive `serde::Serialize`. Errors map to `Error::Json`.
- New module `crates/taskrock/src/draft/command.rs` (declared as `pub mod command;`) with `pub fn run(path: &Path, coverage: bool, json: bool, config_file: Option<&Path>) -> Result<(String, u8), Error>`. It holds the body of `fn check` of `lib.rs`, moved, plus the new branch. `lib.rs` calls it, prints the text and returns the code. `lib.rs` must stay at most 150 lines. With `json` it reads the draft, calls `draft::check::check`, and returns `(render(..)?, 0)` when there are no findings and `(render(..)?, 1)` otherwise; it prints nothing else. A draft that cannot be parsed is an `Error::Draft` and prints nothing on standard output, as before.
- `format::sections(body: &str) -> Vec<(String, String)>` in `crates/taskrock/src/format.rs`: the pairs of heading text and trimmed section text, for each line `## <heading>` outside fenced code blocks, using the same fence rule as `format::section`. Text before the first heading becomes a pair with the heading `""` only when it is not blank.
- CLI, `crates/taskrock/src/cli.rs`, `Command::Check`: add `#[arg(long, conflicts_with = "coverage")] json: bool`. With a config file as `path`, `--json` is refused: `Error::Refused("--json needs a draft folder, not a config file")` (exit 3).
- Contract file: `crates/taskrock/fixtures/draft-json/expected.json` holds the exact output for `crates/taskrock/fixtures/draft-good`. The review package pins it.
- Tests:
  - unit tests in `crates/taskrock/src/draft/json/tests.rs`: same text gives the same hash; a one-character edit of the body changes it; an edit of the front matter changes it; CRLF line endings give the same hash; `format::sections` splits a body with a fenced `## not a heading` line correctly.
  - binary tests in `crates/taskrock/tests/check_json.rs`, which run the built binary (`CARGO_BIN_EXE_taskrock`): `a_good_draft_prints_json_that_parses` (exit 0, `schema` 1, `ok` true, 4 issues, every `hash` matches `^sha256:[0-9a-f]{64}$`, no findings); `output_matches_the_contract_fixture`; `a_bad_draft_prints_findings_and_exits_one` (`fixtures/draft-bad`, exit 1, `ok` false, each finding has `file` and `message`, standard error is empty); `an_edit_changes_only_that_issues_hash` (copy `draft-good` with `taskrock::scratch::Scratch`, edit the body of `T01.md`, the hash of `T01` differs and the others are equal); `json_conflicts_with_coverage` (exit 2); `json_on_a_config_file_is_refused` (exit 3).
- Docs: `README.md` command table, row `check`: add "`--json` prints the parsed draft and its findings as JSON (schema 1)". `docs/structure.md`: the `draft` row names `json` and `command`; the fixtures paragraph names `draft-json/expected.json`. `CHANGELOG.md`, heading `## 0.6.0` (add it above `## 0.5.3` when missing): a bullet for `check --json`, naming the keys of the schema and the exit codes. AGENTS.md rule: each `--json` flag gets a test that runs the binary; the binary tests above are it.

## Steps

1. Write the failing tests.
2. Add `sha2`, the `front` field, `DraftIssue::hash` and `format::sections`.
3. Add `draft/json.rs` and `draft/command.rs`, and move the check dispatch out of `lib.rs`.
4. Add the `--json` flag to `cli.rs`.
5. Generate the contract file with `cargo run --locked --quiet -p taskrock -- check crates/taskrock/fixtures/draft-good --json > crates/taskrock/fixtures/draft-json/expected.json`, read it, and commit it.
6. Edit `README.md`, `docs/structure.md` and `CHANGELOG.md`.
7. Run the Done when commands.
8. List in the pull request each mutation and the test it turned red: hash the body only; return exit 0 with findings; drop `ok`.

## Done when

- [ ] `cargo run --locked --quiet -p taskrock -- check crates/taskrock/fixtures/draft-good --json | jq -e '.schema == 1 and .ok and (.issues | length) == 4 and ([.issues[].hash | test("^sha256:[0-9a-f]{64}$")] | all)'` exits 0
- [ ] `cargo run --locked --quiet -p taskrock -- check crates/taskrock/fixtures/draft-bad --json | jq -e '.ok == false and (.findings | length) > 0'` exits 0, and the same command without `| jq` exits 1
- [ ] `cargo nextest run -p taskrock --locked -E 'binary(check_json)'` exits 0 and its summary line has `6 tests run` and no `failed`
- [ ] `cargo run --locked --quiet -p taskrock -- check crates/taskrock/fixtures/draft-good --json | diff - crates/taskrock/fixtures/draft-json/expected.json` exits 0 with no output
- [ ] `cargo run --locked --quiet -p taskrock -- check crates/taskrock/fixtures/draft-good --json --coverage` exits 2
- [ ] `test "$(wc -l < crates/taskrock/src/lib.rs)" -le 150` exits 0
- [ ] `mise run check` exits 0

## Out of scope

- The keys `wave` and `project` per issue, and any new rule: later tasks add them without a new schema number.
- The review package that reads the document.
