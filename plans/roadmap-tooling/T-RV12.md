+++
key = "T-RV12"
title = "What changed since you approved: a diff for each out-of-date issue"
type = "Task"
parent = "E-REVIEW"
blocked_by = ["T-RV11", "T-RV4"]
milestone = "v0.7.0"
agent = "tailrocks-frontend-engineer"
runtime = "claude"
model = "claude-sonnet-5-5"
effort = "high"
review_agent = "tailrocks-code-reviewer"
review_runtime = "codex"
review_model = "gpt-6.2-sol"
review_effort = "high"
+++
## Outcome

An issue whose mark is out of date shows exactly what changed since the owner reviewed it: a line diff of its text and a list of the front matter values that changed. The review page and the Overview say how many issues changed and link to the first. The owner re-reads the change, not the whole issue.

## Decisions already made

- Package root: `packages/taskrock-review/` of `tailrocks/taskrock`. Every relative path below is relative to it and every command runs in it. `taskrock` means the binary of this checkout: run `cargo build --locked -p taskrock` once at the repository root and put `<repository root>/target/debug` first on `PATH`. The tests find the binary through `test/helpers/taskrock.ts`, and the environment variable `TASKROCK_BIN` overrides its path.
- The text that was seen is stored by the marks API (`T-RV4`): `.review/seen/<hex of the hash>.json` holds `{hash, title, front, body}` of the issue as it was when the mark was written. This task reads it; it does not change what is stored.
- `GET /api/issue/<key>/seen` answers the stored record for the hash of the issue's current mark (404 when the issue has no mark or the record is missing, with the sentence `The text you saw was not kept`). It is read-only and goes through `guard`.
- `src/model/diff.ts` (pure): `diffLines(before: string, after: string): readonly Hunk[]` (a Myers or patience line diff written here; no dependency) with `Hunk = { kind: "same" | "add" | "remove"; lines: readonly string[] }`; `diffIdentity(before, after)` lists the changed front matter values as `{ name, before, after }` (title, type, repo, project, parent, blocked_by, milestone, routing keys). `front` in the stored record is the identity object of the issue; `body` is the body.
- The issue page shows, above the sections, a block `What changed since you reviewed` when the state is out of date: the changed front matter values, then the diff of the body by section with three lines of context, additions marked by a word and a sign (`added`, `removed`), not by colour alone, and inside a changed line only the changed words are marked (a word-level diff of the two lines, so one added sentence in a 120-character line marks that sentence and not the whole line); unchanged text is collapsed behind `Show the unchanged text`. The verdict buttons stay; approving at the new hash replaces the stored record.
- The review page row of an out-of-date issue links to its diff; the readiness panel counts `n out of date`; the Overview says `<n> issues changed since you reviewed` with a link to the first. The count and the first link come from `facts`.
- Tests: `test/diff.test.ts` (one sentence appended to a 120-character line marks only the added words; same text gives one `same` hunk; a changed line; an added section; a removed section; a moved line is a remove and an add; CRLF is not a change; a large body of 5,000 lines diffs within 200 ms); `test/changed.test.ts` (`happy-dom`: a mark approved at hash A and an issue now at hash B shows the changed `milestone` and the changed body lines; a missing record shows the sentence and no diff; the block is absent for a current mark); API test: `/api/issue/<key>/seen` answers the record, 404 without a mark; the real flow in `test/journeys/changed.test.ts` (approve the fixture, edit one issue's body in a copy, wait for the new snapshot, the issue page shows the diff, approve again, the diff disappears; axe smoke check).

## Steps

1. Write the tests.
2. Write `diff.ts`, the route and the issue-page block.
3. Link it from the review page and the Overview.
4. Run the Done when commands.
5. List in the pull request each mutation and the test it turned red: diff against the current text only; show colour alone; keep the record after a new approval.

## Done when

- [ ] `bun run check` exits 0
- [ ] `bun test test/diff.test.ts test/changed.test.ts` exits 0 and its summary has no `fail`
- [ ] `bun test test/journeys/changed.test.ts` exits 0 with Chrome installed
- [ ] `mise run check` exits 0

## Out of scope

- Editing issues in the app.
- A history of more than the last seen text.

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
