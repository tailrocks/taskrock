+++
key = "T-MARKS"
title = "`apply --marks` refuses an issue that is not approved at its current hash"
type = "Task"
parent = "E-RULES"
blocked_by = ["T-OWNER"]
milestone = "v0.7.0"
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

`taskrock apply <draft> --marks <file>` reads the marks of the review app and refuses, before any call to GitHub, unless every issue of the draft has a mark `approved` whose `hash` equals the current `hash` of that issue. It lists each issue that is unmarked, stale or not approved. A dry run is gated the same way.

## Decisions already made

- The marks file, schema 1, written by the review package and read here:
  ```json
  {"schema": 1, "plan": "<plan id>", "marks": {"<key>": {"status": "approved", "hash": "sha256:<64 hex>", "comment": "", "at": "2026-12-08T10:00:00Z"}}}
  ```
  `status` is `approved`, `change` or `question`. `hash` is the `hash` that `check --json` prints for the issue. `comment` and `at` are optional.
- New file `crates/taskrock/src/apply/marks.rs` (declared as `mod marks;`) with: `struct MarksFile { schema: u32, plan: String, marks: BTreeMap<String, Mark> }` (`#[serde(deny_unknown_fields)]`), `struct Mark { status: Status, hash: String, comment: Option<String>, at: Option<String> }` (unknown keys allowed, so a later key is additive), `enum Status { Approved, Change, Question }` (`#[serde(rename_all = "lowercase")]`), `pub(super) fn read(path: &Path) -> Result<MarksFile, Error>` and `pub(super) fn require(draft: &Draft, marks: &MarksFile) -> Result<(), Error>`.
- `read` fails with `Error::Refused` (exit 3) and the message `cannot read the marks file <path>: <reason>` for a missing or invalid file, and with `the marks file has schema <n>; this taskrock reads schema 1`.
- `require` fails with `Error::Refused("the marks are for plan <x>, not <id>")` when the plan ids differ. Otherwise for each issue of the draft in file order it prints one line to standard output and counts it: no mark `unmarked <key> <file>`; a mark whose hash differs `stale <key> <file>`; a mark with the right hash and a status other than `approved` `not approved <key> <status>`. A mark for a key that is not in the draft is ignored. When the count is above 0 it returns `Error::Refused("<n> issues are not approved at their current hash")`.
- `crates/taskrock/src/apply.rs`: `Options` gets `pub marks: Option<PathBuf>` (update every literal: `lib.rs`, `apply/tests.rs`, `tests/sandbox_apply.rs`). In `create_issues`, right after `draft::parse::read(folder)?` and before `config` is loaded, `if let Some(path) = &options.marks { marks::require(&draft, &marks::read(path)?)?; }`. A dry run runs it too.
- `crates/taskrock/src/cli.rs`, `Command::Apply`: `#[arg(long, value_name = "FILE")] marks: Option<PathBuf>`.
- Tests:
  - `crates/taskrock/tests/apply_marks.rs`, with `taskrock::run`, `Cli::parse_from` and an empty `FakeGh`, marks written into a `Scratch` folder from the hashes of `draft::parse::read(fixtures/draft-good)`: `all_approved_passes_the_gate` (the first call of `FakeGh` is the read of `contents/taskrock.toml`, so the gate let the run go on); `an_unmarked_issue_is_refused` (one key missing: `Err(Error::Refused)` and `FakeGh::calls()` is empty); `a_stale_mark_is_refused` (one hash changed; the output line is `stale T01 T01.md`); `a_change_mark_is_refused` (`not approved T01 change`); `a_mark_for_another_plan_is_refused`; `a_dry_run_is_gated` (`--dry-run` with a stale mark is refused); `extra_marks_are_ignored`.
  - binary tests in `crates/taskrock/tests/apply_marks_cli.rs`: `a_stale_mark_exits_3` (the binary, a marks file with a stale hash: exit 3, standard output has `stale T01 T01.md`; it needs no network because the gate comes first) and `a_missing_marks_file_exits_3`.
  - a third binary test in `apply_marks_cli.rs` that proves the contract: `the_hash_of_check_json_is_the_hash_the_gate_reads` (marks built from the `hash` values of `check fixtures/draft-good --json` pass the gate: standard output has none of the lines `unmarked`, `stale` and `not approved`).
- Docs: `docs/setup.md`, the `apply` row, and a new short subsection "Review marks" with the file format and the three lines; `README.md`: the `apply` row; `docs/structure.md`: the `apply` row (child `marks`) and the fixtures. In the text name `apply::marks::require` as the function that enforces the gate. `CHANGELOG.md`, heading `## 0.7.0`: a bullet.

## Steps

1. Write the failing tests.
2. Write `marks.rs`.
3. Add `marks` to `Options` and fix every literal; add the flag.
4. Call the gate in `create_issues`.
5. Edit the docs and `CHANGELOG.md`.
6. Run the Done when commands.
7. List in the pull request each mutation and the test it turned red: gate after the config load; accept a hash of another issue; treat `change` as approved.

## Done when

- [ ] `cargo nextest run -p taskrock --locked -E 'binary(apply_marks) | binary(apply_marks_cli)'` exits 0 and its summary line has `10 tests run` and no `failed`
- [ ] `M=$(mktemp) && cargo run --locked --quiet -p taskrock -- check crates/taskrock/fixtures/draft-good --json | jq '{schema: 1, plan: "holla-csv", marks: (.issues | map({(.key): {status: "approved", hash: .hash}}) | add)}' > "$M" && cargo run --locked --quiet -p taskrock -- apply crates/taskrock/fixtures/draft-good --dry-run --marks "$M" 2>&1 | grep -c 'stale\|unmarked\|not approved'; rm -f "$M"` prints `0` (the gate lets the draft through; the run then stops at the missing GitHub access or lists would-create lines, but never at the gate)
- [ ] `cargo run --locked --quiet -p taskrock -- apply --help | grep -q -- '--marks'` exits 0
- [ ] `cargo nextest run -p taskrock --locked -E 'binary(layout)'` exits 0
- [ ] `mise run check` exits 0

## Out of scope

- Writing marks: the review package does it.
- Marks for issues that are already on GitHub.
- Any other gate.
