+++
key = "T-JSON"
title = "`check --json`: print the parsed draft with a SHA-256 for each issue"
type = "Task"
parent = "E-DRAFT"
blocked_by = ["T-HASHSPEC"]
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

`taskrock check <draft folder> --json` prints one JSON document for every readable folder: the plan with its hash, every issue that parsed with its sections and its content hash, and one list of findings. A file that does not parse is a finding, not a missing document, so one typo among a thousand files never blanks a tool that reads the document. The hash of an issue changes when, and only when, a value that `apply` writes or the body changes (any front matter key, or a `plan.toml` default that the issue inherits) or the owner's approval would mean something else: the part of the issue, the issue before it in that part, or its owner-gate flag changes. The written contract is `docs/approval-hash.md` and its test vectors are `crates/taskrock/fixtures/approval-hash/vectors.json` (task `Publish the approval hash contract and its test vectors`); this task implements them in Rust and reads the vectors in a test.

## Decisions already made

- The schema, version 1. Keys are in this order; `null` is written for an absent optional value; arrays keep file order:
  - top level: `schema` (the number `1`), `ok` (bool: no finding has severity `error`), `complete` (bool: false when a file did not parse, so `issues` lacks it), `plan`, `issues`, `findings`.
  - `plan`: `id`, `repo`, `project` (the URL), `portfolio` (string or null), `milestone` (the plan-wide milestone or null), `milestones` (array of `{title, description}`, `description` null when absent), `hash`, `digest`.
  - each issue: `key`, `file`, `type`, `title`, `repo`, `project` (the URL of the plan's project), `parent` (the raw value or null), `blocked_by` (array of raw values), `milestone` (the issue's own, else the plan's, else null), `routing` (an object with `agent`, `runtime`, `model`, `effort`, `review_agent`, `review_runtime`, `review_model`, `review_effort`, each a string or null), `sections` (array of `{heading, body}` in body order), `hash`.
  - one finding shape for every rule, for the text output and for `--json`: `{file, key, rule, severity, message}`. `key` is the key of the issue in that file or null, `rule` is a stable kebab-case id, `severity` is `error` or `warning`. The text output keeps its line `<file>: <message>`.
  - The text is `serde_json::to_string_pretty` followed by one newline.
- Rules are typed. New file `crates/taskrock/src/draft/check/rule.rs` with `pub enum Rule` and `impl Rule { pub fn id(self) -> &'static str; pub fn severity(self) -> Severity }`. `Finding` becomes `{ file: String, key: Option<String>, rule: Rule, message: String }` and the helper `at(issue, rule, message)` is the only constructor the rules use. The variants and their ids, all severity `error`: `DuplicateKey` `duplicate-key`, `IssueType` `type`, `Parent` `parent`, `Blocker` `blocker`, `LinkCycle` `link-cycle`, `Milestone` `milestone`, `Family` `family`, `Routing` `routing`, `Section` `section`, `BareNumber` `bare-number`, `BodySize` `body-size`, `Title` `title`, `FamilySize` `family-size`, `Parse` `parse`. Later tasks add variants; none adds a free-text rule.
- Parse faults are findings. `draft::parse` gets `pub fn read_lenient(folder: &Path) -> Result<Parsed, Error>` with `pub struct Parsed { pub draft: Draft, pub faults: Vec<Fault> }` and `pub struct Fault { pub file: String, pub message: String }`. A `.md` file with bad TOML, an unknown key, a key that breaks the key rule or no front matter is a `Fault` and is left out of `draft.issues`. A bad `plan.toml` is still `Error::Draft` (nothing can be shown without it). `read(folder)` stays strict: it calls `read_lenient` and returns `Error::Draft` with the first fault, so `apply` never works from a partial draft. An unreadable folder is `Error::Draft` and prints nothing on standard output.
- Exit codes of `check`: 0 when no finding has severity `error`, 1 when one has or the folder cannot be read, 2 for a wrong argument (clap), 3 for a refusal. A consumer tells "the draft has findings" (a document, `ok` false) from "nothing could be read" (no document, standard error) by the document, never by guessing.
- The hash is the approval hash of `docs/approval-hash.md`: `sha256:` and the lower-case hex of SHA-256 of `taskrock-approval-1`, a newline and the canonical JSON (keys sorted by their UTF-8 bytes, no whitespace, the escapes of the contract, no number) of one record of 13 keys: `key`, `type`, `title`, `repo`, `project`, `parent`, `blocked_by`, `milestone`, `routing` (eight keys), `sections` (heading and body, after `taskrock-embed` expansion), `part`, `after` and `owner_gate`. `title`, every heading and every section body are normalised first (one leading BOM removed, `\r\n` and `\r` to `\n`, trailing spaces and tabs removed from each line, blank lines at the ends removed, no final newline; no Unicode normalisation). `part`, `after` and `owner_gate` depend on the whole draft, so the hash is computed for the draft, not for one issue: `draft::approval::hashes(draft: &Draft) -> BTreeMap<String, String>` replaces `DraftIssue::hash` (new file `crates/taskrock/src/draft/approval.rs`, declared as `pub mod approval;`, with `pub fn normalise`, `pub fn canonical` and `pub fn hashes`; the private struct `IssueIdentity` of `draft/json.rs` is the record without those three keys, and a key that a later task adds to it is added to the record, and so hashed by construction, the same way). `issues[]` of the document is in the ascending byte order of `file`, which is also the document order of the contract. `file` is not hashed.
- The plan hash and the digest follow the same canonical JSON. `plan.hash` is `sha256:` and the hex of SHA-256 of the line `taskrock-plan-1`, a newline and the canonical JSON of the object `{id, repo, project, portfolio, milestone, milestones}` (the facts that decide where every issue goes). `plan.digest` is the same construction over the line `taskrock-digest-1`, a newline, `plan.hash`, a newline and then, for each issue in ascending byte order of its key, `<key> <hash>` and a newline. The digest changes when any issue, its part, its order or the plan changes; the signed receipt of a later task signs it.
- Docs: `docs/approval-hash.md` says in its section 7 that the core's reader is `draft::approval` (the task `Publish the approval hash contract and its test vectors` lands the page; this task edits that sentence only).
- Dependency: `sha2`, added with `cargo add sha2 -p taskrock`; commit `Cargo.lock`. No other crate.
- New module `crates/taskrock/src/draft/json.rs` (declared in `draft.rs` as `pub mod json;`) with `pub const SCHEMA: u32 = 1;` and `pub fn render(parsed: &Parsed, findings: &[Finding]) -> Result<String, Error>`. Errors map to `Error::Json`.
- New module `crates/taskrock/src/draft/command.rs` (declared as `pub mod command;`) with `pub fn run(path: &Path, coverage: bool, json: bool, config_file: Option<&Path>) -> Result<(String, u8), Error>`. It holds the body of `fn check` of `lib.rs`, moved, plus the new branch. `lib.rs` must stay at most 150 lines. With `json` it calls `read_lenient`, runs `draft::check::check` on the draft, adds one `Rule::Parse` finding for each fault, and returns the document with code 0 or 1.
- `format::sections(body: &str) -> Vec<(String, String)>` in `crates/taskrock/src/format.rs`: the pairs of heading text and trimmed section text, for each line `## <heading>` outside fenced code blocks, using the same fence rule as `format::section`. Text before the first heading becomes a pair with the heading `""` only when it is not blank.
- CLI, `crates/taskrock/src/cli.rs`, `Command::Check`: add `#[arg(long, conflicts_with = "coverage")] json: bool`. With a config file as `path`, `--json` is refused: `Error::Refused("--json needs a draft folder, not a config file")` (exit 3).
- Contract files: `crates/taskrock/fixtures/draft-json/expected.json` is the exact output for `crates/taskrock/fixtures/draft-good`, and `crates/taskrock/fixtures/draft-json/expected-bad.json` the exact output for `crates/taskrock/fixtures/draft-parse-bad` (a copy of `draft-good` with one file that has an unknown key, one with bad TOML and one with no front matter). The review package pins both.
- Tests:
  - unit tests in `crates/taskrock/src/draft/json/tests.rs`: the same text gives the same hash; a one-character edit of the body changes it; CRLF line endings give the same hash; a rename of the file gives the same hash; `format::sections` splits a body with a fenced `## not a heading` line correctly; `plan.digest` changes when one issue changes and when `plan.toml` changes.
  - the hash covers every value (`crates/taskrock/src/draft/json/hash_tests.rs`): for each front matter key `title`, `type`, `repo`, `parent`, `blocked_by`, `milestone`, `agent`, `runtime`, `model`, `effort`, `review_agent`, `review_runtime`, `review_model`, `review_effort`, an edit of that key alone changes the hash of the issue; for every key except `type`, `parent` and `milestone` it changes no other hash (an edit of `type`, `parent` or `milestone` can move the issue to another part or change what follows it, and the test names the issues whose hash changes: the moved issue, the issue that now follows it, the issue that followed it before, and a container whose first task it was); a change of the `repo` or `milestone` default of `plan.toml` changes the hash of the issues that inherit it and leaves the hash of an issue that sets its own value as it was; `plan.hash` changes when the `repo`, the `project` or a milestone of `plan.toml` changes; moving a task to another milestone, swapping two files inside a part and turning an agent task into an owner gate each change exactly the issues that the contract names.
  - the contract (`crates/taskrock/tests/approval_vectors.rs`): reads `fixtures/approval-hash/vectors.json` and, for each entry of `normalise` and `canonical`, for `plan`, and for each case, builds a draft in a `Scratch` folder from the `issues` of the case, runs `draft::approval::hashes` and `plan_hash` and `digest`, and compares every `part`, `after`, `owner_gate`, `hash` and `digest` of the file; a case that is not in the file or a key of the record that is not in `fields` fails the test.
  - binary tests in `crates/taskrock/tests/check_json.rs`, which run the built binary (`CARGO_BIN_EXE_taskrock`): `a_good_draft_prints_json_that_parses` (exit 0, `schema` 1, `ok` true, `complete` true, 4 issues, every `hash` matches `^sha256:[0-9a-f]{64}$`, no findings); `output_matches_the_contract_fixture`; `a_bad_draft_prints_findings_and_exits_one` (`fixtures/draft-bad`, exit 1, `ok` false, each finding has `file`, `rule`, `severity` and `message`, standard error is empty); `a_file_that_does_not_parse_is_a_finding` (`fixtures/draft-parse-bad`: exit 1, `complete` false, three findings with `rule` `parse`, the other issues are listed, output matches `expected-bad.json`); `an_edit_changes_only_that_issues_hash` (copy `draft-good` with `taskrock::scratch::Scratch`, edit the body of `T01.md`, the hash of `T01` differs and the others are equal); `an_unreadable_folder_prints_no_document` (exit 1, standard output empty, standard error holds the reason); `json_conflicts_with_coverage` (exit 2); `json_on_a_config_file_is_refused` (exit 3).
- Docs: `README.md` command table, row `check`: add "`--json` prints the parsed draft and its findings as JSON (schema 1)". `docs/structure.md`: the `draft` row names `json`, `command` and `check::rule`; the fixtures paragraph names `draft-json/expected.json`, `draft-json/expected-bad.json` and `draft-parse-bad`. `CHANGELOG.md`, heading `## 0.6.0` (add it above `## 0.5.3` when missing; a pull request that finds it present keeps both sides): a bullet for `check --json`, naming the keys of the schema, the finding shape and the exit codes. AGENTS.md rule: each `--json` flag gets a test that runs the binary; the binary tests above are it.
- Other tasks run in parallel with this one and edit the same docs and the same `CHANGELOG.md` heading. The pull request that merges second rebases and keeps both bullets.

## Steps

1. Write the failing tests.
2. Add `sha2`, `rule.rs`, the `Rule`-typed `Finding`, `read_lenient` and `format::sections`; move every existing rule to the typed `at`.
3. Add `IssueIdentity`, `PlanIdentity`, `draft/approval.rs` and `draft/json.rs`, then `draft/command.rs`, and move the check dispatch out of `lib.rs`.
4. Add the `--json` flag to `cli.rs`.
5. Generate both contract files with `cargo run --locked --quiet -p taskrock -- check <fixture> --json > <file>`, read them, and commit them.
6. Edit `README.md`, `docs/structure.md` and `CHANGELOG.md`.
7. Run the Done when commands.
8. List in the pull request each mutation and the test it turned red: hash the body only; leave `routing` out of the hash; leave `part`, `after` or `owner_gate` out; normalise nothing; sort by UTF-16 units; ignore the `plan.toml` default; return exit 0 with an error finding; drop `ok` or `complete`; print nothing for a file that does not parse.

## Done when

- [ ] `cargo run --locked --quiet -p taskrock -- check crates/taskrock/fixtures/draft-good --json | jq -e '.schema == 1 and .ok and .complete and (.issues | length) == 4 and ([.issues[].hash | test("^sha256:[0-9a-f]{64}$")] | all) and (.plan.hash | startswith("sha256:")) and (.plan.digest | startswith("sha256:"))'` exits 0
- [ ] `cargo run --locked --quiet -p taskrock -- check crates/taskrock/fixtures/draft-bad --json | jq -e '.ok == false and (.findings | length) > 0 and ([.findings[] | has("rule") and has("severity") and has("key")] | all)'` exits 0, and the same command without `| jq` exits 1
- [ ] `cargo run --locked --quiet -p taskrock -- check crates/taskrock/fixtures/draft-parse-bad --json | jq -e '.complete == false and ([.findings[] | select(.rule == "parse")] | length) == 3'` exits 0
- [ ] `cargo nextest run -p taskrock --locked -E 'binary(check_json)'` exits 0 and its summary line has `8 tests run` and no `failed`
- [ ] `cargo nextest run -p taskrock --locked -E 'binary(approval_vectors)'` exits 0 and its summary line has no `failed` (the vectors of the contract, 84 hashes)
- [ ] `cargo run --locked --quiet -p taskrock -- check crates/taskrock/fixtures/draft-good --json | diff - crates/taskrock/fixtures/draft-json/expected.json` exits 0 with no output
- [ ] `cargo run --locked --quiet -p taskrock -- check crates/taskrock/fixtures/draft-good --json --coverage` exits 2
- [ ] `test "$(wc -l < crates/taskrock/src/lib.rs)" -le 150` exits 0
- [ ] `mise run check` exits 0

## Out of scope

- The keys `wave`, `size`, `builds` and `story`, and any new rule: later tasks add them without a new schema number.
- The review package that reads the document.
- A per-issue `project` and per-owner configs (the `check` config task).
