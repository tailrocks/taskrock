+++
key = "T-RV16"
title = "Export the change requests, show apply progress and the key-to-issue map"
type = "Task"
parent = "E-REVIEW"
blocked_by = ["T-RV11", "T-APPLIED"]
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

The owner can copy every change request and question as one text for the agents. After `taskrock apply` starts, the review page shows how many issues are created (`412 of 1,019`), whether the run stopped on its budget or a rate limit, and each approved key with the number and link of its GitHub issue.

## Decisions already made

- Package root: `packages/taskrock-review/` of `tailrocks/taskrock`. Every relative path below is relative to it and every command runs in it. `taskrock` means the binary of this checkout: run `cargo build --locked -p taskrock` once at the repository root and put `<repository root>/target/debug` first on `PATH`. The tests find the binary through `test/helpers/taskrock.ts`, and the environment variable `TASKROCK_BIN` overrides its path.
- Export: `GET /api/requests` answers one Markdown text and `#/review` has the button `Copy change requests` (and `Download`). Format: a heading line `# Change requests for plan <id> (<n>)`, then for each ask and each mark with status `change` or `question` in key order: `## <key>: <title>`, the status word, the comment as written, and the issue file path. Out-of-date marks are listed with `(changed since)`; answered questions say `(answered)`. The text has no HTML and is the same text the agent would otherwise get in the conversation. The file `<draft>/.review/requests.md` is not written by the app: the button is the only output.
- Apply progress: the server reads `<draft>/.review/applied.json`, the result file of `taskrock apply --result` (schema 1, the contract `docs/apply-result.md`, written by the task `apply --result`), parses it with zod (`src/shared/applied-schema.ts`, strict on the keys of the contract, and it calls the invariants of the contract: a file that breaks one is `not a valid apply result` and shows no progress), and answers `GET /api/applied`: the file's `plan`, `state`, `total`, `done`, `created`, `existing`, `failed`, `failures`, `startedAt`, `updatedAt`, `finishedAt`, `resumeAt` and `keyToIssue` as they are. The server watches the file with the draft watcher; the page updates without a reload. `running` is `state` equal to `running` and `updatedAt` less than 120 seconds ago; a `running` file older than that is shown as `The run stopped without an end line: run the same command again`. The append-only journal (`--journal`) is not read by the app.
- `Route` gets `{ kind: "applied" }`: the page `#/applied` shows the progress bar (a number, not an animation), the stop reason in words (`Stopped at the budget: run the same command again`), the rerun command, and a table of key, title, GitHub number and link for every created issue. The review page shows one line of the same progress when the file exists. Once an issue has a GitHub number, its issue page shows `Created: <repo>#<number>` as a link and no longer offers the verdict buttons.
- A result file that names another plan id, or another `digest` than the snapshot's `plan.digest`, is shown with the line `applied.json is for another draft`, and no created issue is linked from it.
- Tests: `test/requests.test.ts` (the exact text for a fixture with one change, one question, one answered question and one stale mark); `test/applied.test.ts` (the three fixtures of `fixtures/apply-result/` (`budget.json`, a copy of the core's, a `rate_limit.json` with `resumeAt` and a `failed.json` with one failure) give the right counts and words; a file that breaks an invariant is refused; another plan or digest is shown as another draft; a `running` file that is older than 120 seconds says it stopped); `test/applied-page.test.ts`; journey `test/journeys/applied.test.ts` (rewrite `applied.json` in a copy of the fixture while the page is open, the numbers change without a reload; axe smoke check; no sideways scroll at 400 px). The result files for the tests are fixtures; `test/applied-fixtures-sync.test.ts` fails when `fixtures/apply-result/budget.json` differs from `crates/taskrock/fixtures/apply-result/budget.json` (a dry run writes nothing, so no test runs `apply` here).

## Steps

1. Write the tests.
2. Write the schema, the two routes, the page and the button.
3. Run the Done when commands.
4. List in the pull request each mutation and the test it turned red: show a created count from the plan and not from the file; trust a `running` file with no recent write; accept a file of another digest; export a stale mark as current.

## Done when

- [ ] `bun run check` exits 0
- [ ] `bun test test/requests.test.ts test/applied.test.ts test/applied-page.test.ts` exits 0 and its summary has no `fail`
- [ ] `bun test test/journeys/applied.test.ts` exits 0 with Chrome installed
- [ ] `mise run check` exits 0

## Out of scope

- Running or scheduling `taskrock apply` from the app.
- Reading GitHub: the app calls no GitHub API.
