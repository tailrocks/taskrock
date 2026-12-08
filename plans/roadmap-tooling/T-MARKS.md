+++
key = "T-MARKS"
title = "`apply --marks` refuses what is not approved at its current hash"
type = "Task"
parent = "E-GATE"
blocked_by = ["T-JSON", "T-HASHSPEC", "T-OPTS", "T-REPO2", "T-PROJ", "T-OWNERS"]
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

`taskrock apply <draft> --marks <file>` reads the marks of the review app and refuses, before its first write to GitHub, unless the plan settings and every issue that this run would create (Initiatives and Epics included) are approved at their current hash. It lists each issue that is unmarked, stale or not approved. A dry run is gated the same way. An issue that already exists on GitHub needs no mark when `apply` would write nothing to it; an existing issue that this run would link, block or add to its project is gated like a new one.

## Decisions already made

- The marks file, schema 1, written by the review package and read here:
  ```json
  {"schema": 1, "plan": "<plan id>", "plan_hash": "sha256:<64 hex>", "marks": {"<key>": {"status": "approved", "hash": "sha256:<64 hex>", "comment": "", "updated": 1765160000000}}, "asks": {}}
  ```
  `status` is `approved`, `change` or `question`. `hash` is the `hash` that `check --json` prints for the issue, the hash the owner saw: the approval hash of `docs/approval-hash.md`, which covers the issue's text and routing, its part, the issue before it in that part and its owner-gate flag. `plan_hash` is the `plan.hash` of the same document, the plan settings the owner approved. `comment` and `updated` are optional here (the review app writes them). `asks` and any other top-level key are ignored, so a later key is additive.
- New file `crates/taskrock/src/apply/marks.rs` (declared as `mod marks;`) with `struct MarksFile { schema: u32, plan: String, plan_hash: String, marks: BTreeMap<String, Mark> }` (unknown top-level keys allowed), `struct Mark { status: Status, hash: String, comment: Option<String> }` (unknown keys allowed), `enum Status { Approved, Change, Question }` (`#[serde(rename_all = "lowercase")]`), `pub(super) fn read(path: &Path) -> Result<MarksFile, Error>`, `pub(super) fn require_plan(draft: &Draft, marks: &MarksFile) -> Result<(), Error>` and `pub(super) fn require_issues(draft: &Draft, marks: &MarksFile, gated: &BTreeSet<String>) -> Result<(), Error>`, where `gated` is `create` and `touched` together.
- `read` fails with `Error::Refused` (exit 3) and the message `cannot read the marks file <path>: <reason>` for a missing or invalid file, and with `the marks file has schema <n>; this taskrock reads schema 1`.
- `require_plan` runs first, offline: `Error::Refused("the marks are for plan <x>, not <id>")` when the plan ids differ, and `Error::Refused("the plan settings changed since the owner approved them (plan.toml: repo, project, milestones): approve the plan again in the review app")` when `plan_hash` differs from the `plan.hash` of `draft::approval::plan_hash(&draft, &findings)` (`findings` are the findings of the `check` that `apply` runs first; `None` when a structural finding exists is `Error::Refused("the draft has structural findings: run taskrock check")`).
- `require_issues` runs after `apply` has read which issues already exist and before its first write; `create` holds the keys it would create and `touched` the keys of existing issues that this run would write to: those with a `blocked_by` that is not linked on GitHub yet those that are not yet an item of their project, and those that the task `apply adopts only issues it can prove are its own` adopted by author with no line in the journal (read-only, from the same reads that `blockers.rs` and `project.rs` make before they write: `blockers::missing_links(gh, draft, found)` and `project::missing_items(gh, draft, found)`, two pure read functions that this task extracts). The gate covers `create` and `touched`: a changed `blocked_by` on an issue that exists is therefore approved, not written silently. For each issue of `gated` in file order it prints one line to standard output and counts it: no mark `unmarked <key> <file>`; a mark whose hash differs `stale <key> <file>`; a mark with the right hash and a status other than `approved` `not approved <key> <status>`. A mark for a key that is not in `gated` is ignored. When the count is above 0 it returns `Error::Refused("<n> issues are not approved at their current hash")`. The hash an issue is compared with is the entry of `draft::approval::hashes(&draft, &findings)`, which covers every front matter key, the `plan.toml` defaults the issue inherits, the part, the previous issue of the part and the owner-gate flag, so an edit of `repo`, `milestone`, `agent`, `model`, `effort`, `type` or a default of `plan.toml` makes the mark stale.
- `crates/taskrock/src/apply.rs`: `Options` gets `pub marks: Option<PathBuf>` (`Default` gives `None`; no literal changes since the task T-OPTS). Two lines in `apply::preflight` (`crates/taskrock/src/apply/preflight.rs`): step 3, right after the owners gate and before any config is read, `if let Some(path) = &options.marks { marks::require_plan(&draft, &marks::read(path)?)?; }`; and step 8, after the listing of GitHub (`find_existing`, `links::resolve`) and before `execute` makes its first write (the milestone creation is in `execute`), the call of `require_issues` with the keys that are not on GitHub yet. Reads of GitHub before the gate are allowed, writes are not. A dry run runs both calls too. Extend `preflight_reads_in_the_documented_order` with both.
- `crates/taskrock/src/cli.rs`, `ApplyArgs`: `#[arg(long, value_name = "FILE")] marks: Option<PathBuf>`; `From<&ApplyArgs> for Options` copies it.
- Tests:
  - `crates/taskrock/tests/apply_marks.rs`, with `taskrock::run`, `Cli::parse_from` and `FakeGh`, marks written into a `Scratch` folder from `check --json` of `fixtures/draft-good`: `all_approved_passes_the_gate` (the first write call of `FakeGh` is made, so the gate let the run go on); `an_unmarked_issue_is_refused` (one key missing: `Err(Error::Refused)` and `FakeGh::calls()` holds no write); `a_stale_mark_is_refused` (one hash changed; the output line is `stale T01 T01.md`); `a_change_mark_is_refused` (`not approved T01 change`); `a_container_needs_a_mark` (the Initiative and the Epic unmarked: both are listed); `a_mark_for_another_plan_is_refused`; `a_changed_plan_is_refused` (edit the `repo` default of `plan.toml` after the marks: the plan message); `an_edit_of_any_front_matter_key_is_stale` (for `agent`, `model`, `effort`, `milestone`, `repo`: the mark of that issue is stale); `an_existing_issue_with_nothing_to_write_needs_no_mark` (the listing holds `T01` with its marker, its blockers linked and its project item present, and no mark for `T01`: the gate passes); `a_changed_blocker_on_an_existing_issue_is_gated` (`T01` exists, its draft gained `blocked_by = ["T02"]` that is not linked on GitHub, and its mark has the old hash: `stale T01 T01.md`, `Err(Error::Refused)`, no write); `a_dry_run_is_gated` (`--dry-run` with a stale mark is refused); `extra_marks_are_ignored`; `the_vectors_pass_the_gate` (for each case of `fixtures/approval-hash/vectors.json`, build the draft, write marks from the `hash` values of the file: the gate passes); `a_move_to_another_part_is_stale` (marks of the base case, then `T2` moves to the second milestone: the marks of `T2` and `T3` are stale, no other); `a_swap_inside_a_part_is_stale` (the case `reorder-in-part`: `T1` and `T2` stale); `the_gate_makes_no_write` (every refusal above leaves no `POST`, `PATCH` or `PUT` in `FakeGh::calls()`).
  - binary tests in `crates/taskrock/tests/apply_marks_cli.rs`: `a_changed_plan_exits_3` (a marks file whose `plan_hash` is wrong: exit 3 and the plan message on standard error; the plan gate is offline, so the binary needs no network) and `a_missing_marks_file_exits_3`; and `the_hash_of_check_json_is_the_hash_the_gate_reads` (marks built from the `hash` values and the `plan.hash` of `check fixtures/draft-good --json` pass `require_plan`). The `stale` lines are tested through `FakeGh` above, because they come after the listing of GitHub.
- Docs: `docs/setup.md`, the `apply` row, and a new short subsection "Review marks" with the file format and the three lines; `README.md`: the `apply` row; `docs/structure.md`: the `apply` row (child `marks`) and the fixtures. In the text name `apply::marks::require_plan` and `apply::marks::require_issues` as the functions that enforce the gate and state the same conditions. `CHANGELOG.md`, heading `## 0.6.0`: a bullet.
- This gate is a workflow guard against stale approvals, not a defence against an agent that writes the marks file or runs `apply` without `--marks`: the control for a production apply is the workflow gate (the credential exists only inside a run that the owner approves on GitHub: tasks `Create the apply credential` and `The apply workflow`), the signed receipt of the task `apply --marks verifies a signed receipt` is a second layer and a mistake guard, and a dry run and this plan stay advisory. The keys of the marks file are the draft keys, and a mark under a key that is not in the draft is ignored; the review app carries the approvals of the prototype over to the draft keys through `_shared/key-map.json` (task `Open the converted ChainArgos draft in the review app`), so this task never reads a prototype key.

## Steps

1. Write the failing tests.
2. Write `marks.rs`.
3. Add `marks` to `Options` and the flag to `ApplyArgs`.
4. Add the two lines of `preflight`.
5. Edit the docs and `CHANGELOG.md`.
6. Run the Done when commands.
7. List in the pull request each mutation and the test it turned red: gate after the first write; accept the hash of another issue; treat `change` as approved; skip containers; ignore `plan_hash`.

## Done when

- [ ] `cargo nextest run -p taskrock --locked -E 'binary(apply_marks) | binary(apply_marks_cli)'` exits 0 and its summary line has `19 tests run` and no `failed`
- [ ] `M=$(mktemp) && B=$(mktemp) && D=crates/taskrock/fixtures/draft-good && cargo run --locked --quiet -p taskrock -- check $D --json | jq '{schema: 1, plan: .plan.id, plan_hash: .plan.hash, marks: (.issues | map({(.key): {status: "approved", hash: .hash}}) | add)}' > "$M" && jq '.plan_hash = "sha256:00"' "$M" > "$B" && { cargo run --locked --quiet -p taskrock -- apply $D --dry-run --marks "$B" >/dev/null 2>&1; test $? -eq 3; } && cargo run --locked --quiet -p taskrock -- apply $D --dry-run --marks "$M" 2>&1 | grep -c 'stale\|unmarked\|not approved'; rm -f "$M" "$B"` prints `0` (a marks file with a wrong plan hash is refused with exit 3, which proves the gate runs; the right marks file then passes it, and the run stops at GitHub access or lists would-create lines, never at the gate; the box prints nothing when the wrong file is not refused)
- [ ] `cargo run --locked --quiet -p taskrock -- apply --help | grep -q -- '--marks'` exits 0
- [ ] `cargo nextest run -p taskrock --locked -E 'binary(layout)'` exits 0
- [ ] `mise run check` exits 0

## Out of scope

- Writing marks: the review package does it.
- The signed receipt and the owner allowlist (their own tasks).
- Any other gate.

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
