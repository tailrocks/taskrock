+++
key = "T-HASHSPEC"
title = "Publish the approval hash contract and its test vectors"
type = "Task"
parent = "E-GATE"
milestone = "v0.6.0"
agent = "tailrocks-docs-writer"
runtime = "claude"
model = "claude-sonnet-5-5"
effort = "medium"
review_agent = "tailrocks-code-reviewer"
review_runtime = "codex"
review_model = "gpt-6.2-sol"
review_effort = "medium"
+++
## Outcome

The repository holds one written contract for the approval hash, `docs/approval-hash.md`, and one file of test vectors, `crates/taskrock/fixtures/approval-hash/vectors.json` (input, expected hash), with the generator that made it. The Rust core (`check --json` and `apply --marks`) and the review app (`packages/taskrock-review`) each read the same vectors in a test, so a change on one side that the other does not follow turns a test red, not an approval stale on the owner's screen.

## Decisions already made

- The contract and the vectors exist as drafts on the planning branch: the page `git show origin/plan/roadmap-tooling:plans/roadmap-tooling/_spec/approval-hash.md`, the vectors `plans/roadmap-tooling/_spec/approval-hash-vectors.json` (the case count, the hash count and the cases that expect `null` are read from the file by the `jq` of the Done when, never typed here), the reference implementation `plans/roadmap-tooling/_spec/approval-hash-ref.ts` and its tests `plans/roadmap-tooling/_spec/approval-hash-ref.test.ts`. Fetch the branch (`git fetch origin plan/roadmap-tooling`) and read each with `git show origin/plan/roadmap-tooling:<path>`. The vectors were checked against a second implementation written from the page alone (strict TypeScript, scratch, not shipped): its comparisons (normalise, canonical JSON, the plan hash, and every hash, part, `after` and digest of every case) agree. This task copies them in; it does not change a rule. A rule that is wrong is a Bug filed under this initiative, with the case that shows it.
- Files, exactly these five and nothing else:
  - `docs/approval-hash.md`: the page, copied as it is with its first line and the section 8 table ("Who runs what") adjusted to the real paths of the repository, and a line at the top that says the page is the contract of `DraftIssue` hashes, `plan.hash` and `plan.digest`.
  - `crates/taskrock/fixtures/approval-hash/vectors.json`: copied byte for byte.
  - `crates/taskrock/fixtures/approval-hash/generate.ts`: the reference implementation, strict TypeScript for Bun, with the path of the output changed to `vectors.json` in its own folder. `bun generate.ts` rewrites the vectors, `bun generate.ts --check` exits 1 when the file differs and `bun generate.ts --fields` prints the number of base keys of the record (13). The contract changes only by a change of this file, a regenerated `vectors.json` and a change of both consumers in the same pull request. Exactly one task regenerates `vectors.json` in a release, and it is this one: the later tasks `size`, `story`, `wave` (of a milestone) and `builds` find their cases already in the file. The key `wave` of an issue (R5-D21) has five cases of its own, `issue-wave-equals-milestone-wave`, `issue-wave-beats-milestone-wave`, `container-wave-is-the-fallback`, `container-wave-yields-to-its-tasks` and `wave-zero-is-a-part`, with `uses` empty because the task that parses it is `Expand check` and it is not pending; it is not a record key, so `optional_issue_keys` and `optional_plan_keys` do not change (the key `uses` of a case names the feature) and only append a case when the file has none for a new rule.
  - `crates/taskrock/fixtures/approval-hash/generate.test.ts`: `approval-hash-ref.test.ts` with its import changed to `./generate`; twelve tests named `vectors_regenerate_identically`, `hashes_are_null_when_structure_is_broken`, `a_key_absent_from_a_draft_does_not_change_hashes`, `a_lone_surrogate_is_rejected`, `a_hard_break_is_kept`, `document_order_is_by_the_bytes_of_file`, `part_is_the_wave_and_the_milestone_title_is_hashed` `no_unicode_normalisation_composed_and_decomposed_titles_hash_differently`, `an_issue_wave_gives_the_part_when_no_milestone_has_a_wave`, `an_issue_wave_beats_its_milestones_wave`, `a_container_wave_is_a_fallback_and_never_beats_a_task_below_it` and `wave_zero_is_a_part_and_not_an_absent_wave`.
  - `crates/taskrock/fixtures/approval-hash/README.md`: five lines: what the folder holds, the three commands (`bun generate.ts`, `--check`, `bun test`), and who reads the vectors (the tests `approval_vectors` of the core and `approval-vectors.test.ts` of the review package).
- The `CHANGELOG.md` heading `## 0.6.0` gets one bullet: the hash is one written contract with test vectors.
- This task changes no Rust and no package code. The two consumers are the tasks `check --json` (the core) and `One SnapshotSource` (the review app); each lists its test of the vectors in its own Done when.

## Steps

1. Fetch the planning branch and copy the five files.
2. Adjust the page, the generator path and the import of the test; run `bun generate.ts --check` and `bun test generate.test.ts`.
3. Write the README of the folder and the changelog bullet.
4. Run the Done when commands.
5. List in the pull request each mutation and the test it turned red: let `derive` walk a cycle without a visited set; hash a draft with a duplicate key; keep the order in which the issues arrive; drop the omit-when-absent rule for `size`; strip a hard break; replace a lone surrogate.

## Done when

- [ ] `bun crates/taskrock/fixtures/approval-hash/generate.ts --check` exits 0
- [ ] `bun test crates/taskrock/fixtures/approval-hash/generate.test.ts` exits 0 and its summary has `12 pass` and `0 fail` (the twelve tests of the list above, one for each name)
- [ ] `git show origin/plan/roadmap-tooling:plans/roadmap-tooling/_spec/approval-hash-vectors.json | cmp - crates/taskrock/fixtures/approval-hash/vectors.json` exits 0 (the copy is byte for byte; no count is typed in this task)
- [ ] `jq -e '.schema == 1 and .algorithm == "taskrock-approval-1" and (.cases | length) > 0 and ([.cases[] | select(.expected == null)] | length) > 0 and ([.cases[] | (.expected // [])[]] | length) > (.cases | length) and (["issue-wave-equals-milestone-wave", "issue-wave-beats-milestone-wave", "container-wave-is-the-fallback", "container-wave-yields-to-its-tasks", "wave-zero-is-a-part"] - [.cases[].name] | length == 0) and (.optional_issue_keys == ["builds", "size"]) and (.optional_plan_keys == ["story", "wave"])' crates/taskrock/fixtures/approval-hash/vectors.json` exits 0
- [ ] `test "$(jq '.fields | length' crates/taskrock/fixtures/approval-hash/vectors.json)" = "$(bun crates/taskrock/fixtures/approval-hash/generate.ts --fields)"` exits 0 (the count is read from the generator, not typed here)
- [ ] `test -f docs/approval-hash.md && grep -c 'taskrock-approval-1' docs/approval-hash.md` prints a number above 0
- [ ] `git diff --name-only origin/main...HEAD | LC_ALL=C sort` prints exactly `CHANGELOG.md`, `crates/taskrock/fixtures/approval-hash/README.md`, `crates/taskrock/fixtures/approval-hash/generate.test.ts`, `crates/taskrock/fixtures/approval-hash/generate.ts`, `crates/taskrock/fixtures/approval-hash/vectors.json` and `docs/approval-hash.md`, one per line
- [ ] `mise run check` exits 0

## Out of scope

- Computing the hash in Rust or in the review app (the tasks `check --json` and `One SnapshotSource`).
- Any change of a rule of the contract.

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
