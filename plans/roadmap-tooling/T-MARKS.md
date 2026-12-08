+++
key = "T-MARKS"
title = "`apply --marks` refuses what is not approved at its current hash"
type = "Task"
parent = "E-GATE"
blocked_by = ["T-JSON", "T-HASHSPEC"]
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

`taskrock apply <draft> --marks <file>` reads the marks of the review app and refuses, before its first write to GitHub, unless the plan settings and every issue that this run would create (Initiatives and Epics included) are approved at their current hash. It lists each issue that is unmarked, stale or not approved. A dry run is gated the same way. An issue that already exists on GitHub needs no mark.

## Decisions already made

- The marks file, schema 1, written by the review package and read here:
  ```json
  {"schema": 1, "plan": "<plan id>", "plan_hash": "sha256:<64 hex>", "marks": {"<key>": {"status": "approved", "hash": "sha256:<64 hex>", "comment": "", "updated": 1765160000000}}, "asks": {}}
  ```
  `status` is `approved`, `change` or `question`. `hash` is the `hash` that `check --json` prints for the issue, the hash the owner saw: the approval hash of `docs/approval-hash.md`, which covers the issue's text and routing, its part, the issue before it in that part and its owner-gate flag. `plan_hash` is the `plan.hash` of the same document, the plan settings the owner approved. `comment` and `updated` are optional here (the review app writes them). `asks` and any other top-level key are ignored, so a later key is additive.
- New file `crates/taskrock/src/apply/marks.rs` (declared as `mod marks;`) with `struct MarksFile { schema: u32, plan: String, plan_hash: String, marks: BTreeMap<String, Mark> }` (unknown top-level keys allowed), `struct Mark { status: Status, hash: String, comment: Option<String> }` (unknown keys allowed), `enum Status { Approved, Change, Question }` (`#[serde(rename_all = "lowercase")]`), `pub(super) fn read(path: &Path) -> Result<MarksFile, Error>`, `pub(super) fn require_plan(draft: &Draft, marks: &MarksFile) -> Result<(), Error>` and `pub(super) fn require_issues(draft: &Draft, marks: &MarksFile, create: &BTreeSet<String>) -> Result<(), Error>`.
- `read` fails with `Error::Refused` (exit 3) and the message `cannot read the marks file <path>: <reason>` for a missing or invalid file, and with `the marks file has schema <n>; this taskrock reads schema 1`.
- `require_plan` runs first, offline: `Error::Refused("the marks are for plan <x>, not <id>")` when the plan ids differ, and `Error::Refused("the plan settings changed since the owner approved them (plan.toml: repo, project, milestones): approve the plan again in the review app")` when `plan_hash` differs from the `plan.hash` of `draft::json::plan_hash(draft)`.
- `require_issues` runs after `apply` has read which issues already exist and before its first write; `create` holds the keys it would create. For each issue of `create` in file order it prints one line to standard output and counts it: no mark `unmarked <key> <file>`; a mark whose hash differs `stale <key> <file>`; a mark with the right hash and a status other than `approved` `not approved <key> <status>`. A mark for a key that is not in `create` is ignored. When the count is above 0 it returns `Error::Refused("<n> issues are not approved at their current hash")`. The hash an issue is compared with is the entry of `draft::approval::hashes(draft)`, which covers every front matter key, the `plan.toml` defaults the issue inherits, the part, the previous issue of the part and the owner-gate flag, so an edit of `repo`, `milestone`, `agent`, `model`, `effort`, `type` or a default of `plan.toml` makes the mark stale.
- `crates/taskrock/src/apply.rs`: `Options` gets `pub marks: Option<PathBuf>` (update every literal: `lib.rs`, `apply/tests.rs`, `tests/sandbox_apply.rs`). In `create_issues`: right after `draft::parse::read(folder)?` and before the config is loaded, `if let Some(path) = &options.marks { marks::require_plan(&draft, &marks::read(path)?)?; }`; at the place where the existing issues are known and before the first write, the call of `require_issues` with the keys that are not on GitHub yet. Read `create_issues` and `apply/existing.rs` to find the place; reads of GitHub before the gate are allowed, writes are not. A dry run runs both calls too.
- `crates/taskrock/src/cli.rs`, `Command::Apply`: `#[arg(long, value_name = "FILE")] marks: Option<PathBuf>`.
- Tests:
  - `crates/taskrock/tests/apply_marks.rs`, with `taskrock::run`, `Cli::parse_from` and `FakeGh`, marks written into a `Scratch` folder from `check --json` of `fixtures/draft-good`: `all_approved_passes_the_gate` (the first write call of `FakeGh` is made, so the gate let the run go on); `an_unmarked_issue_is_refused` (one key missing: `Err(Error::Refused)` and `FakeGh::calls()` holds no write); `a_stale_mark_is_refused` (one hash changed; the output line is `stale T01 T01.md`); `a_change_mark_is_refused` (`not approved T01 change`); `a_container_needs_a_mark` (the Initiative and the Epic unmarked: both are listed); `a_mark_for_another_plan_is_refused`; `a_changed_plan_is_refused` (edit the `repo` default of `plan.toml` after the marks: the plan message); `an_edit_of_any_front_matter_key_is_stale` (for `agent`, `model`, `effort`, `milestone`, `repo`: the mark of that issue is stale); `an_existing_issue_needs_no_mark` (the listing holds `T01` with its marker and no mark for `T01`: the gate passes); `a_dry_run_is_gated` (`--dry-run` with a stale mark is refused); `extra_marks_are_ignored`; `the_vectors_pass_the_gate` (for each case of `fixtures/approval-hash/vectors.json`, build the draft, write marks from the `hash` values of the file: the gate passes); `a_move_to_another_part_is_stale` (marks of the base case, then `T2` moves to the second milestone: the marks of `T2` and `T3` are stale, no other); `a_swap_inside_a_part_is_stale` (the case `reorder-in-part`: `T1` and `T2` stale); `the_gate_makes_no_write` (every refusal above leaves no `POST`, `PATCH` or `PUT` in `FakeGh::calls()`).
  - binary tests in `crates/taskrock/tests/apply_marks_cli.rs`: `a_changed_plan_exits_3` (a marks file whose `plan_hash` is wrong: exit 3 and the plan message on standard error; the plan gate is offline, so the binary needs no network) and `a_missing_marks_file_exits_3`; and `the_hash_of_check_json_is_the_hash_the_gate_reads` (marks built from the `hash` values and the `plan.hash` of `check fixtures/draft-good --json` pass `require_plan`). The `stale` lines are tested through `FakeGh` above, because they come after the listing of GitHub.
- Docs: `docs/setup.md`, the `apply` row, and a new short subsection "Review marks" with the file format and the three lines; `README.md`: the `apply` row; `docs/structure.md`: the `apply` row (child `marks`) and the fixtures. In the text name `apply::marks::require_plan` and `apply::marks::require_issues` as the functions that enforce the gate and state the same conditions. `CHANGELOG.md`, heading `## 0.6.0`: a bullet.
- This gate is a workflow guard against stale approvals, not a defence against an agent that writes the marks file: the signed receipt of the task `Confirm and create` is the control for a production apply, and a dry run and this plan stay advisory.

## Steps

1. Write the failing tests.
2. Write `marks.rs`.
3. Add `marks` to `Options` and fix every literal; add the flag.
4. Call the two gates in `create_issues`.
5. Edit the docs and `CHANGELOG.md`.
6. Run the Done when commands.
7. List in the pull request each mutation and the test it turned red: gate after the first write; accept the hash of another issue; treat `change` as approved; skip containers; ignore `plan_hash`.

## Done when

- [ ] `cargo nextest run -p taskrock --locked -E 'binary(apply_marks) | binary(apply_marks_cli)'` exits 0 and its summary line has `18 tests run` and no `failed`
- [ ] `M=$(mktemp) && D=crates/taskrock/fixtures/draft-good && cargo run --locked --quiet -p taskrock -- check $D --json | jq '{schema: 1, plan: .plan.id, plan_hash: .plan.hash, marks: (.issues | map({(.key): {status: "approved", hash: .hash}}) | add)}' > "$M" && cargo run --locked --quiet -p taskrock -- apply $D --dry-run --marks "$M" 2>&1 | grep -c 'stale\|unmarked\|not approved'; rm -f "$M"` prints `0` (the gate lets the draft through; the run then stops at GitHub access or lists would-create lines, never at the gate)
- [ ] `cargo run --locked --quiet -p taskrock -- apply --help | grep -q -- '--marks'` exits 0
- [ ] `cargo nextest run -p taskrock --locked -E 'binary(layout)'` exits 0
- [ ] `mise run check` exits 0

## Out of scope

- Writing marks: the review package does it.
- The signed receipt and the owner allowlist (their own tasks).
- Any other gate.
