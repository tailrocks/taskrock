+++
key = "T-JSON-MIG"
title = "Migrate every `check` rule to a typed finding and read a draft leniently"
type = "Task"
parent = "E-DRAFT"
blocked_by = ["T-JSON-EXP"]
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

Every finding of every existing rule carries its own rule id and the key of its issue, and a file that does not parse is a finding instead of an error that stops the read. No output of `check` changes. After this task no caller of the old constructor `Finding::untyped` is left except the contract task's own deletion of it.

## Decisions already made

- Every rule of `crates/taskrock/src/draft/check/` builds its findings with `at(issue, rule, message)` and the ids of `T-JSON-EXP`: the rules of `graph.rs` (`blocker` for a `blocked_by` value that is not a key, `link-cycle` through `report_cycles`, `parent` for a bad parent), `milestones` (`milestone`), the family rules (`family`, `family-size`), the routing rules (`routing`), the body rules of `body.rs` (`section`, `bare-number`, `body-size`) and `titles` (`title`), and the issue type rule (`type`). A finding about `plan.toml` or an unreadable folder has the rule `plan`, the file `plan.toml` (or `.` for a folder that cannot be read) and no key. The message texts do not change.
- Parse faults are findings. `draft::parse` gets `pub fn read_lenient(folder: &Path) -> Result<Parsed, Error>` with `pub struct Parsed { pub draft: Draft, pub faults: Vec<Fault> }` and `pub struct Fault { pub file: String, pub message: String }`. A `.md` file with bad TOML, an unknown key, a key that breaks the key rule, a lone surrogate (a TOML escape `\uD800` is refused by the parser) or no front matter is a `Fault` and is left out of `draft.issues`. A bad or missing `plan.toml`, or a folder that cannot be read, is `Error::Draft`. `read(folder)` stays strict: it calls `read_lenient` and returns `Error::Draft` with the first fault, so `apply` never works from a partial draft.
- `check` adds one finding with the rule `parse` for each fault of a lenient read (the function `draft::check::parse_findings(faults: &[Fault]) -> Vec<Finding>`, key null, file the file of the fault). Nothing calls it from the command line yet: the contract task does.
- Tests: `crates/taskrock/src/draft/parse/tests.rs` (or a sibling listed in `docs/structure.md`): `a_lone_surrogate_is_a_parse_fault` (a title `"a\uD800b"` in a front matter gives a `Fault`), `read_is_strict_and_read_lenient_is_not` (a folder with one bad file: `read` returns `Error::Draft`, `read_lenient` returns the other issues and one fault), `a_bad_plan_toml_is_an_error_in_both`. `crates/taskrock/src/draft/check/rule_tests.rs`: `every_rule_has_a_distinct_id` (the ids of all variants are unique and kebab-case; `Untyped` and `TestWarning` are the only variants outside the list of `T-JSON-EXP`) and `each_existing_rule_gives_its_id` (one scratch draft for each rule, taken from the cases that the existing tests of `draft/check` already build, asserting the `rule.id()` and the key of the first finding).
- Docs: `docs/structure.md`: the `draft` row names `parse::read_lenient`. `CHANGELOG.md`, heading `## 0.6.0`: no new bullet (no user-visible change).
- Other tasks run in parallel and edit the same files. The pull request that merges second rebases and keeps both sides.

## Steps

1. Run `check` on every folder of `crates/taskrock/fixtures/draft-*` with the binary of the base commit and save the standard output, the standard error and the exit code of each in a scratch file `before.txt` outside the repository.
2. Write the failing tests.
3. Move each rule of `check/` to `at`, one file at a time, running `cargo nextest run -p taskrock --locked` after each.
4. Add `read_lenient`, `Parsed`, `Fault` and `parse_findings`; make `read` a strict wrapper.
5. Edit `docs/structure.md`.
6. Run the Done when commands.

## Done when

- [ ] `cargo nextest run -p taskrock --locked -E 'test(a_lone_surrogate_is_a_parse_fault) | test(read_is_strict_and_read_lenient_is_not) | test(a_bad_plan_toml_is_an_error_in_both) | test(every_rule_has_a_distinct_id) | test(each_existing_rule_gives_its_id)'` exits 0 and its summary line has `5 tests run` and no `failed`
- [ ] `for f in crates/taskrock/fixtures/draft-*; do echo "== $f"; cargo run --locked --quiet -p taskrock -- check "$f" 2>&1; echo "exit $?"; done | diff - before.txt` exits 0 with no output
- [ ] `test "$(grep -rn 'Finding::untyped' crates/taskrock/src/draft/check/*.rs | grep -v 'rule.rs' | wc -l)" = 0 && test "$(grep -rln 'at(' crates/taskrock/src/draft/check/*.rs | wc -l)" -ge 5` exits 0 (no rule file builds an untyped finding, and at least five rule files call `at`)
- [ ] `mise run check` exits 0

## Out of scope

- Printing JSON, the hash in the output, the `--json` flag, the fixtures of the document (`T-JSON`).
- Removing `Rule::Untyped` and `Finding::untyped` (`T-JSON` deletes them).
- Any new rule.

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
