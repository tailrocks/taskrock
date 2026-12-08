+++
key = "T-JSON-EXP"
title = "Expand `check`: the approval hash module, rule ids and the wave of a milestone, beside the old findings"
type = "Task"
parent = "E-DRAFT"
blocked_by = ["T-JSON-PRE", "T-HASHSPEC"]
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

`draft::approval` computes the content hash of every issue, the plan hash and the plan digest of a structurally valid draft, as the written contract `docs/approval-hash.md` says, and the vectors of the contract pass in a test. Nothing prints a hash yet and the old findings still work: this task adds the new form next to the old one. The hash of an issue changes when, and only when, a value that `apply` writes or the body changes (any front matter key, or a `plan.toml` default that the issue inherits) or the owner's approval would mean something else: the part (the wave) of the issue, the issue before it in that part, or its owner-gate flag changes. While a finding of the rule `duplicate-key`, `parent`, `parent-cycle` or `parse` exists, the hash is not defined and every function answers `None`.

## Decisions already made

- The names that later tasks call, exactly: `draft::approval::hashes(draft: &Draft, findings: &[Finding]) -> Option<BTreeMap<String, String>>`, `draft::approval::plan_hash(draft: &Draft, findings: &[Finding]) -> Option<String>` and `draft::approval::plan_digest(draft: &Draft, findings: &[Finding]) -> Option<String>`. Each returns `None` when a finding has `Rule::is_structural()`. New file `crates/taskrock/src/draft/approval.rs` (declared `pub mod approval;`) with these three, `pub fn normalise`, `pub fn canonical` and the constants `APPROVAL_ALGORITHM` (`taskrock-approval-1`), `PLAN_ALGORITHM` (`taskrock-plan-1`), `DIGEST_ALGORITHM` (`taskrock-digest-1`). The module `json` (the contract task) holds no hash function: it prints what `approval` returns.
- Rule ids, all severity `Error`, added to `Rule` (`draft/check/rule.rs`): `DuplicateKey` `duplicate-key`, `IssueType` `type`, `Parent` `parent`, `Blocker` `blocker`, `LinkCycle` `link-cycle`, `ParentCycle` `parent-cycle`, `Milestone` `milestone`, `Family` `family`, `Routing` `routing`, `Section` `section`, `BareNumber` `bare-number`, `BodySize` `body-size`, `Title` `title`, `FamilySize` `family-size`, `Parse` `parse`, `Plan` `plan`. `Rule::is_structural(self) -> bool` is true for `DuplicateKey`, `Parent`, `ParentCycle` and `Parse`. A new helper `at(issue: &DraftIssue, rule: Rule, message: String) -> Finding` (key set to the issue's key) sits next to `Finding::untyped`. Later tasks add variants; none adds a free-text rule.
- Only the three structural rules move to `at` in this task, because `hashes` reads them: the duplicate-key rule, the parent rule and the cycle rules. `report_cycles` of `draft/check/graph.rs` takes the rule as an argument, so the two kinds of cycle (`blocked_by`: `LinkCycle`, `parent`: `ParentCycle`) have two ids and the same message text. Every other rule keeps `Finding::untyped` until `T-JSON-MIG`.
- The hash is the approval hash of `docs/approval-hash.md`: `sha256:` and the lower-case hex of SHA-256 of `taskrock-approval-1`, a newline and the canonical JSON (keys sorted by their UTF-8 bytes, no whitespace, the escapes of the contract, no number) of one record of 13 keys, always present: `key`, `type`, `title`, `repo`, `project`, `parent`, `blocked_by`, `milestone`, `routing` (eight keys), `sections` (heading and body, after `taskrock-embed` expansion), `part` (the wave of the issue as a decimal string, or null: its own `wave` key, else the wave of its milestone; for an Epic or an Initiative the wave of the first task below it that has one, else its own wave), `after` and `owner_gate`, plus the optional keys `size` and `builds` of the contract, which are left out of the record while absent. `title`, every heading and every section body are normalised first, by the rules of section 2 of the contract (one leading BOM removed, `\r\n` and `\r` to `\n`, blank lines at the ends removed, a whitespace-only line in the middle emptied, trailing spaces and tabs removed from each line except that a line that is not the last and ends with two or more spaces keeps them (a Markdown hard break), no final newline; no Unicode normalisation). `part`, `after` and `owner_gate` depend on the whole draft, so the hash is computed for the draft, not for one issue. `hashes` sorts the issues by the bytes of `file` itself; every walk through `parent` (the first task of a container, the descendants) keeps a visited set, so it ends on any input. The private structs `IssueIdentity` (the 13 base keys; the optional keys are `Option` or `Vec` fields with `#[serde(skip_serializing_if = ...)]`) and `PlanIdentity` are in `approval.rs`. A key outside the closed set of the contract (`size`, `builds`, `story`, `wave`) is a new algorithm id, never an added field. `file` is not hashed.
- The plan hash is `sha256:` and the hex of SHA-256 of the line `taskrock-plan-1`, a newline and the canonical JSON of `{id, repo, project, portfolio, milestone, milestones}` (the facts that decide where every issue goes; `wave` of a milestone, as a decimal string, and `story` are in it only while present). The digest is the same construction over the line `taskrock-digest-1`, a newline, the plan hash, a newline and then, for each issue in ascending byte order of its key, `<key> <hash>` and a newline. The digest changes when any issue, its part, its order or the plan changes; the signed receipt of a later task signs it.
- Waves are part of the data here, so `part` works from the first release: `crates/taskrock/src/draft/parse.rs` `RawMilestone` gets `wave: Option<u32>` and `crates/taskrock/src/draft.rs` `Milestone` gets `pub wave: Option<u32>` (the task `Waves as ordered milestones` adds only the rule that compares waves). An issue file may carry `wave = <integer from 0>` (R5-D21): `RawIssue.wave: Option<u32>` and `DraftIssue.wave: Option<u32>`, and a value that is not a whole number from 0 is the parse fault `wave must be a whole number from 0`. The one function that answers the wave of an issue is `pub fn wave_of(draft: &Draft, issue: &DraftIssue) -> Option<u32>` in `crates/taskrock/src/draft.rs`: the issue's own `wave`, else the `wave` of the milestone that the issue names, else of the plan's `milestone`, else `None`. `approval.rs`, `json.rs` and the rule of the task `Waves as ordered milestones` call it, and nothing else computes a wave. The key `wave` of an issue is not a record key: it reaches the hash only through `part`, and wave 0 is the part `"0"`, never `null`.
- `format::sections(body: &str) -> Vec<(String, String)>` in `crates/taskrock/src/format.rs`: the pairs of heading text and trimmed section text, for each line `## <heading>` outside fenced code blocks, using the same fence rule as `format::section`. Text before the first heading becomes a pair with the heading `""` only when it is not blank.
- Dependency: `sha2`, added with `cargo add sha2 -p taskrock`; commit `Cargo.lock`. No other crate.
- Tests. Unit tests in `crates/taskrock/src/draft/approval/tests.rs`: the same text gives the same hash; a one-character edit of the body changes it; CRLF line endings give the same hash; a rename of the file gives the same hash; `format::sections` splits a body with a fenced `## not a heading` line correctly; the digest changes when one issue changes and when `plan.toml` changes. `crates/taskrock/src/draft/approval/hash_tests.rs`: for each front matter key `title`, `type`, `repo`, `parent`, `blocked_by`, `milestone`, `agent`, `runtime`, `model`, `effort`, `review_agent`, `review_runtime`, `review_model`, `review_effort`, an edit of that key alone changes the hash of the issue; for every key except `type`, `parent` and `milestone` it changes no other hash (an edit of `type`, `parent` or `milestone` can move the issue to another part or change what follows it, and the test names the issues whose hash changes); a change of the `repo` or `milestone` default of `plan.toml` changes the hash of the issues that inherit it and leaves an issue that sets its own value as it was; the plan hash changes when the `repo`, the `project` or a milestone of `plan.toml` changes; moving a task to another milestone, swapping two files inside a part and turning an agent task into an owner gate each change exactly the issues that the contract names; `an_issue_wave_beats_its_milestones_wave` (an issue whose `wave` differs from its milestone's has the part of its own key, and only that issue and the one that now follows it change), `wave_zero_is_a_part` (wave 0 gives the part `"0"`) and `a_wave_that_is_not_a_whole_number_is_a_parse_fault` (`wave = -1`, `wave = 1.5` and `wave = "2"` each give `Error::Draft` that names the file).
- The contract test `crates/taskrock/tests/approval_vectors.rs` reads `fixtures/approval-hash/vectors.json` and, for each entry of `normalise` and `canonical`, for `plan`, and for each case, builds a draft in a `Scratch` folder from the `issues` of the case (the helper is `crates/taskrock/tests/common/mod.rs`; the case plan, with the `wave` of each milestone, is written into the `plan.toml`, and the `wave` of each issue that has one into its front matter), runs `hashes`, `plan_hash` and `plan_digest` on the findings of `draft::check::check`, and compares every `part`, `after`, `owner_gate`, `hash` and `digest` of the file. A case whose `expected` is `null` must give `None` and name, in the findings, every rule of its `faults`. A case that is not in the file, or a key of the record that is not in `fields`, fails the test. The features that a later task adds are listed in `const PENDING: &[&str] = &["size", "story", "builds"]`: a case whose `uses` names one is counted and printed as `pending <feature>` and not run, and the test fails when `PENDING` names a feature that no case uses. The task that adds a feature deletes its name from the list in its own pull request, and the case then has to pass. A `normalise` entry with `reject` is not run here (a Rust `String` cannot hold a lone surrogate); `T-JSON-MIG` covers it.
- Docs: `docs/approval-hash.md` says in its section 8 that the core's reader is `draft::approval` (the task `Publish the approval hash contract and its test vectors` lands the page; this task edits that sentence only). `docs/structure.md`: the `draft` row names `approval` and `format::sections`. `CHANGELOG.md`, heading `## 0.6.0`: a bullet "the approval hash of `docs/approval-hash.md` is computed by `draft::approval`".
- Other tasks run in parallel and edit the same docs and the same `CHANGELOG.md` heading. The pull request that merges second rebases and keeps both sides.

## Steps

1. Write the failing tests and the `common` helper.
2. Add `sha2`, `Milestone.wave` with its parse, and `format::sections`.
3. Add the rule ids, `is_structural` and `at`, and move the three structural rules to `at`.
4. Add `approval.rs`: `normalise`, `canonical`, `hashes`, `plan_hash`, `plan_digest`.
5. Make `approval_vectors.rs` pass, with `PENDING`.
6. Edit the docs and `CHANGELOG.md`.
7. Run the Done when commands.
8. List in the pull request each mutation and the test it turned red: hash the body only; leave `routing` out of the hash; leave `part`, `after` or `owner_gate` out; normalise nothing; strip a hard break; sort by UTF-16 units; ignore the `plan.toml` default; hash a parent cycle; ignore the `wave` key of an issue; treat wave 0 as absent.

## Done when

- [ ] `cargo nextest run -p taskrock --locked -E 'binary(approval_vectors)'` exits 0, its summary line has no `failed`, and its output prints at least one line `pending size`
- [ ] `cargo nextest run -p taskrock --locked -E 'test(approval::)'` exits 0 and its summary line has no `failed` and a `tests run` count above 0
- [ ] `cargo nextest run -p taskrock --locked -E 'test(an_issue_wave_beats_its_milestones_wave) | test(wave_zero_is_a_part) | test(a_wave_that_is_not_a_whole_number_is_a_parse_fault)'` exits 0 and its summary line has `3 tests run` and no `failed` (a missing test runs fewer)
- [ ] `cargo tree -p taskrock --depth 1 | grep -c sha2` prints `1`
- [ ] `test "$(grep -rl 'approval::plan_hash' crates | wc -l | tr -d ' ')" -ge 1 && ! grep -rn 'json::plan[_]' crates docs` exits 0 and prints nothing (the new path is used first; the pattern is written with a bracket so that this line does not match itself, and a missing `crates` folder fails the first part)
- [ ] `cargo run --locked --quiet -p taskrock -- check crates/taskrock/fixtures/draft-good` prints `OK 4 issues` and exits 0 (no output changed)
- [ ] `mise run check` exits 0

## Out of scope

- Printing a hash (`check --json`, the contract task).
- The rule ids of the other rules, `read_lenient` and the `parse` finding (`T-JSON-MIG`).
- The keys `size`, `builds` and `story` (their tasks add them, without a new algorithm id), the rule that compares waves, and any new rule.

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
