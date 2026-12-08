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

- The contract and the vectors exist as drafts on the planning branch: the page `git show origin/plan/roadmap-tooling:plans/roadmap-tooling/_spec/approval-hash.md`, the vectors `plans/roadmap-tooling/_spec/approval-hash-vectors.json` (14 cases, 84 hashes) and the reference implementation `plans/roadmap-tooling/_spec/approval-hash-ref.ts`. Fetch the branch (`git fetch origin plan/roadmap-tooling`) and read each with `git show origin/plan/roadmap-tooling:<path>`. The vectors were checked against a second implementation written from the page alone (Python, not shipped), and the 84 hashes agree. This task copies them in; it does not change a rule. A rule that is wrong is a Bug filed under this initiative, with the case that shows it.
- Files, exactly these four and nothing else:
  - `docs/approval-hash.md`: the page, copied as it is with its first line and the section 7 table adjusted to the real paths of the repository, and a line at the top that says the page is the contract of `DraftIssue` hashes, `plan.hash` and `plan.digest`.
  - `crates/taskrock/fixtures/approval-hash/vectors.json`: copied byte for byte.
  - `crates/taskrock/fixtures/approval-hash/generate.ts`: the reference implementation, strict TypeScript for Bun, with the path of the output changed to `vectors.json` in its own folder. `bun generate.ts` rewrites the vectors and `bun generate.ts --check` exits 1 when the file differs. The contract changes only by a change of this file, a regenerated `vectors.json` and a change of both consumers in the same pull request.
  - `crates/taskrock/fixtures/approval-hash/README.md`: five lines: what the folder holds, the two commands, and who reads the vectors (the tests `approval_vectors` of the core and `approval-vectors.test.ts` of the review package).
- The `CHANGELOG.md` heading `## 0.6.0` gets one bullet: the hash is one written contract with test vectors.
- This task changes no Rust and no package code. The two consumers are the tasks `check --json` (the core) and `One SnapshotSource` (the review app); each lists its test of the vectors in its own Done when.

## Steps

1. Fetch the planning branch and copy the four files.
2. Adjust the page and the generator path; run `bun generate.ts --check`.
3. Write the README of the folder and the changelog bullet.
4. Run the Done when commands.

## Done when

- [ ] `bun crates/taskrock/fixtures/approval-hash/generate.ts --check` exits 0
- [ ] `jq -e '.schema == 1 and .algorithm == "taskrock-approval-1" and (.cases | length) == 14 and ([.cases[].expected[]] | length) == 84 and (.fields | length) == 13' crates/taskrock/fixtures/approval-hash/vectors.json` exits 0
- [ ] `test -f docs/approval-hash.md && grep -c 'taskrock-approval-1' docs/approval-hash.md` prints a number above 0
- [ ] `git diff --name-only origin/main...HEAD | LC_ALL=C sort` prints exactly `CHANGELOG.md`, `crates/taskrock/fixtures/approval-hash/README.md`, `crates/taskrock/fixtures/approval-hash/generate.ts`, `crates/taskrock/fixtures/approval-hash/vectors.json` and `docs/approval-hash.md`, one per line
- [ ] `mise run check` exits 0

## Out of scope

- Computing the hash in Rust or in the review app (the tasks `check --json` and `One SnapshotSource`).
- Any change of a rule of the contract.
