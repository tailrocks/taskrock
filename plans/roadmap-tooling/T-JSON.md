+++
key = "T-JSON"
title = "`check --json`: print the parsed draft with a SHA-256 for each issue"
type = "Task"
parent = "E-DRAFT"
blocked_by = ["T-JSON-MIG"]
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

`taskrock check <draft folder> --json` prints one JSON document for every readable folder: the plan with its hash, every issue that parsed with its sections and its content hash, and one list of findings. A file that does not parse is a finding, not a missing document, and so is a `plan.toml` that is missing or does not parse and a folder that cannot be read: one typo among a thousand files never blanks a tool that reads the document. Only a wrong argument (exit 2), a refusal (exit 3) and a crash print no document. This is the last of four tasks (`T-JSON-PRE`, `T-JSON-EXP`, `T-JSON-MIG`, `T-JSON`): it prints what `draft::approval` computes (the contract is `docs/approval-hash.md`; while a structural finding exists every `hash`, `plan.hash` and `plan.digest` is `null`) and deletes the old untyped path.

## Decisions already made

- The schema, version 1. Keys are in this order; `null` is written for an absent optional value; arrays keep file order:
  - top level: `schema` (the number `1`), `ok` (bool: no finding has severity `error`), `complete` (bool: false when a file did not parse, so `issues` lacks it), `plan` (null only in the fatal document below), `issues`, `findings`.
  - `plan`: `id`, `repo`, `project` (the URL), `portfolio` (string or null), `milestone` (the plan-wide milestone or null), `milestones` (array of `{title, description, wave}`, `description` null when absent, `wave` an integer or null), `hash` and `digest` (from `draft::approval::plan_hash` and `plan_digest`; null for an invalid draft), `algorithms` (`{approval: "taskrock-approval-1", plan: "taskrock-plan-1", digest: "taskrock-digest-1"}`: the constants of `draft/approval.rs`).
  - the fatal document, for a `plan.toml` that is missing or invalid and for a folder that cannot be read: `{"schema":1,"ok":false,"complete":false,"plan":null,"issues":[],"findings":[{"file":"plan.toml","key":null,"rule":"plan","severity":"error","message":"..."}]}` and exit 1 (`file` is `.` for a folder that cannot be read).
  - each issue: `key`, `file`, `type`, `title`, `repo`, `project`, `parent` (the raw value or null), `blocked_by` (array of raw values), `milestone` (the issue's own, else the plan's, else null), `wave` (integer or null: `draft::wave_of`, the issue's own `wave` key, else the wave of its milestone), `routing` (`agent`, `runtime`, `model`, `effort`, `review_agent`, `review_runtime`, `review_model`, `review_effort`, each a string or null), `sections` (array of `{heading, body}` in body order, from `format::sections`), `hash` (from `draft::approval::hashes`; null for an invalid draft). `issues[]` is in the ascending byte order of `file`.
  - one finding shape for every rule, for the text output and for `--json`: `{file, key, rule, severity, message}`, `rule` the `Rule::id`, `severity` `error` or `warning`. The text output keeps its line `<file>: <message>`. The text is `serde_json::to_string_pretty` followed by one newline.
- New module `crates/taskrock/src/draft/json.rs` (declared `pub mod json;`): `pub const SCHEMA: u32 = 1;`, `pub fn render(parsed: &Parsed, findings: &[Finding]) -> Result<String, Error>` and `pub fn render_fatal(file: &str, message: &str) -> Result<String, Error>` (`Rule::Plan`). Errors map to `Error::Json`. `draft/command.rs` `run` gets the parameter `json: bool`: with it, it calls `read_lenient`; on `Error::Draft` it returns the fatal document with code 1; else it runs `draft::check::check`, adds `parse_findings`, and returns the document with code 0 (no error finding) or 1.
- Exit codes of `check`: 0 when no finding has severity `error`, 1 when one has (a document is printed in `--json` mode), 2 for a wrong argument, 3 for a refusal.
- CLI, `crates/taskrock/src/cli.rs`, `Command::Check`: `#[arg(long, conflicts_with = "coverage")] json: bool`. With a config file as `path`, `--json` is refused: `Error::Refused("--json needs a draft folder, not a config file")` (exit 3).
- The contract, deleted: `Rule::Untyped`, `Finding::untyped` and every use of them.
- Contract files: `crates/taskrock/fixtures/draft-json/expected.json` is the exact output for `crates/taskrock/fixtures/draft-good`, and `expected-bad.json` the exact output for `crates/taskrock/fixtures/draft-parse-bad` (a copy of `draft-good` with one file that has an unknown key, one with bad TOML and one with no front matter).
- Tests in `crates/taskrock/tests/check_json.rs`, which run the built binary (`CARGO_BIN_EXE_taskrock`), eleven: `a_good_draft_prints_json_that_parses`, `output_matches_the_contract_fixture`, `a_bad_draft_prints_findings_and_exits_one` (`draft-bad`, standard error empty), `a_file_that_does_not_parse_is_a_finding` (`draft-parse-bad`: exit 1, `complete` false, three `parse` findings, the other issues listed, output equals `expected-bad.json`), `an_edit_changes_only_that_issues_hash`, `an_unreadable_folder_is_a_finding` (`plan` null, one `plan` finding in the file `.`), `a_bad_plan_toml_is_a_finding` (an unknown key, and the file removed: `plan` null, `issues` empty), `hashes_are_null_when_structure_is_broken` (parents of each other, a duplicate key, `parent = "NOPE"`: each exits 1 within 5 seconds with every hash null), `plan_algorithms_are_printed`, `json_conflicts_with_coverage` (exit 2), `json_on_a_config_file_is_refused` (exit 3). In `approval_vectors.rs`, `cli_hashes_equal_the_vectors`: for each case, runs the binary with `--json` on the scratch draft and compares every `.issues[].hash`, `.plan.hash` and `.plan.digest` with the file (a case with `expected` null prints null).
- Docs: `README.md` command table, row `check`: add "`--json` prints the parsed draft and its findings as JSON (schema 1)". `docs/structure.md`: the `draft` row names `json`; the fixtures paragraph names `draft-json/expected.json`, `draft-json/expected-bad.json` and `draft-parse-bad`. `CHANGELOG.md`, heading `## 0.6.0`: a bullet for `check --json` (keys, finding shape, exit codes); a second pull request on that heading keeps both sides. AGENTS.md: each `--json` flag gets a test that runs the binary; the tests above are it.

## Steps

1. Write the failing tests.
2. Add `json.rs` and the `json` branch of `command.rs`, and the `--json` flag.
3. Delete `Rule::Untyped` and `Finding::untyped`.
4. Generate both contract files with `cargo run --locked --quiet -p taskrock -- check <fixture> --json > <file>`, read them, and commit them.
5. Edit `README.md`, `docs/structure.md` and `CHANGELOG.md`.
6. Run the Done when commands.
7. List in the pull request each mutation and the test it turned red: exit 0 with an error finding; drop `ok` or `complete`; print nothing for a bad file; hash a parent cycle.

## Done when

- [ ] `cargo run --locked --quiet -p taskrock -- check crates/taskrock/fixtures/draft-good --json | jq -e '.schema == 1 and .ok and .complete and (.issues | length) == 4 and ([.issues[].hash | test("^sha256:[0-9a-f]{64}$")] | all) and (.plan.hash | startswith("sha256:")) and (.plan.digest | startswith("sha256:")) and .plan.algorithms.approval == "taskrock-approval-1"'` exits 0
- [ ] `cargo run --locked --quiet -p taskrock -- check crates/taskrock/fixtures/draft-bad --json | jq -e '.ok == false and (.findings | length) > 0 and ([.findings[] | has("rule") and has("severity") and has("key")] | all)'` exits 0, and the same command without `| jq` exits 1
- [ ] `cargo run --locked --quiet -p taskrock -- check crates/taskrock/fixtures/draft-parse-bad --json | jq -e '.complete == false and ([.findings[] | select(.rule == "parse")] | length) == 3'` exits 0
- [ ] `cargo run --locked --quiet -p taskrock -- check crates/taskrock/fixtures --json | jq -e '.ok == false and .complete == false and .plan == null and .issues == [] and .findings[0].rule == "plan" and .findings[0].file == "plan.toml"'` exits 0, and the same command without `| jq` exits 1
- [ ] `cargo nextest run -p taskrock --locked -E 'binary(check_json) | test(cli_hashes_equal_the_vectors)'` exits 0 and its summary line has `12 tests run` and no `failed`
- [ ] `cargo run --locked --quiet -p taskrock -- check crates/taskrock/fixtures/draft-good --json | diff - crates/taskrock/fixtures/draft-json/expected.json` exits 0 with no output
- [ ] `cargo run --locked --quiet -p taskrock -- check crates/taskrock/fixtures/draft-good --json --coverage` exits 2
- [ ] `test "$(grep -rn 'Untyped\|Finding::untyped' crates/taskrock/src | wc -l)" = 0` exits 0
- [ ] `mise run check` exits 0

## Out of scope

- The keys `size`, `builds` and `story`, the rule that compares waves, and any new rule.
- The review package that reads the document.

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
