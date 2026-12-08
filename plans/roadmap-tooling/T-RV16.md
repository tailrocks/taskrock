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

The owner can copy every change request and question as one text for the agents. After an apply run has written its result file (`dispatch.ts collect` downloads it from the workflow run; a local `taskrock apply --result` writes the same file), the review page shows how many issues are created (`<done> of <total>` from the result file, for example `412 of 859`), whether the run stopped on its budget or a rate limit, and each approved key with the number and link of its GitHub issue.

## Decisions already made

- Package root: `packages/taskrock-review/` of `tailrocks/taskrock`. Every relative path below is relative to it and every command runs in it. `taskrock` means the binary of this checkout: run `cargo build --locked -p taskrock` once at the repository root and put `<repository root>/target/debug` first on `PATH`. The tests find the binary through `test/helpers/taskrock.ts`, and the environment variable `TASKROCK_BIN` overrides its path.
- Export: `GET /api/requests` answers one Markdown text and `#/review` has the button `Copy change requests` (and `Download`). Format: a heading line `# Change requests for plan <id> (<n>)`, then for each ask and each mark with status `change` or `question` in key order: `## <key>: <title>`, the status word, the comment as written, and the issue file path. Out-of-date marks are listed with `(changed since)`; answered questions say `(answered)`. The text has no HTML and is the same text the agent would otherwise get in the conversation. Each entry prints the version of its mark or ask (`version <updated>`), and the text ends with the instruction for the agent: answer each question by writing `<draft>/.review/replies.json` as the skill `taskrock-plan` describes (`{"schema": 1, "replies": {"<key>": {"to": <the version printed for that question>, "text": "...", "at": "<UTC ISO 8601>"}}}`), and never call the app's HTTP API: it has no route for a reply. The file `<draft>/.review/requests.md` is not written by the app: the button is the only output.
- Apply progress: the server reads `<draft>/.review/applied.json`, the result file of `taskrock apply --result` (schema 1, the contract `docs/apply-result.md`, written by the task `apply --result`), parses it with zod (`src/shared/applied-schema.ts`, strict on the keys of the contract, and it calls the invariants of the contract: a file that breaks one is `not a valid apply result` and shows no progress), and answers `GET /api/applied`: the file's `plan`, `state`, `total`, `done`, `created`, `existing`, `failed`, `failures`, `startedAt`, `updatedAt`, `finishedAt`, `resumeAt` and `keyToIssue` as they are. The server watches the file with the draft watcher; the page updates without a reload. `running` is `state` equal to `running` and `updatedAt` at most 30 seconds ago; a `running` file older than that is `interrupted` and is shown as `The run was interrupted (no update for <n> seconds): run the same command again, it is safe`. A killed `apply` (Ctrl-C, a crash) writes no end, so the reader decides, with the rule of `docs/apply-result.md`. A `rate_limit` file with `resumeAt` null (a secondary limit) is not dropped and is not shown as `nothing created`: it shows the counts and the keys it has, and `Try again after <updatedAt + 1 hour>`; with `resumeAt` it shows `Try again after <resumeAt>`. A valid file is never replaced by the sentence `Nothing has been applied yet` while `keyToIssue` has keys. The append-only journal (`--journal`) is not read by the app.
- `Route` gets `{ kind: "applied" }`: the page `#/applied` shows the progress bar (a number, not an animation), the stop reason in words (`Stopped at the budget: run the same command again`), the rerun command, and a table of key, title, GitHub number and link for every created issue. The review page shows one line of the same progress when the file exists. Once an issue has a GitHub number, its issue page shows `Created: <repo>#<number>` as a link and no longer offers the verdict buttons.
- A result file that names another plan id, or another `digest` than the snapshot's `plan.digest`, is shown with the line `applied.json is for another draft`, and no created issue is linked from it. The key-to-issue map is looked up by the draft key only (`keyToIssue[key]`), with no fallback from a bare key to the key of another plan: in the prototype 56 bare keys occur in more than one plan, and a fallback would link an issue of one plan to a created issue of another. A test, `a_bare_key_does_not_find_another_plans_issue`, covers it.
- Tests: `test/requests.test.ts` (the exact text for a fixture with one change, one question, one answered question and one stale mark); `test/applied.test.ts` (the four fixtures of `fixtures/apply-result/` (`budget.json`, `rate_limit.json` with `resumeAt` null, `rate_limit_primary.json` with `resumeAt` and `failed.json` with one failure; copies of the core's) give the right counts and words, and the `rate_limit.json` page lists its two created issues and says `Try again after` one hour after `updatedAt`; a file that breaks an invariant is refused; another plan or digest is shown as another draft; a `running` file whose `updatedAt` is 31 seconds old is `interrupted` and one that is 29 seconds old is `running`); `test/applied-page.test.ts`; journey `test/journeys/applied.test.ts` (rewrite `applied.json` in a copy of the fixture while the page is open, the numbers change without a reload; axe smoke check; no sideways scroll at 400 px). The result files for the tests are fixtures; `test/applied-fixtures-sync.test.ts` fails when `fixtures/apply-result/budget.json` differs from `crates/taskrock/fixtures/apply-result/budget.json` (a dry run writes nothing, so no test runs `apply` here).
- Times of `applied.json` are read as the contract says (`_spec/apply-result.md`): UTC ISO 8601 with `Z` and whole seconds, `2026-12-14T09:30:05Z`. `src/shared/applied-schema.ts` accepts only `^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$` and refuses a fraction (`...05.123Z`) and an offset (`...05+00:00`), which the prototype's reader accepted (R5-42). One test with the three vectors: `applied_time_is_whole_seconds_z`.
- The exported change requests name every issue by its draft key and open with `Plan digest: <full digest>` (`plan.digest`), so the agent that receives them and the owner who reads them refer to one snapshot; the test is `the_export_names_keys_and_the_plan_digest`.

## Steps

1. Write the tests.
2. Write the schema, the two routes, the page and the button.
3. Run the Done when commands.
4. List in the pull request each mutation and the test it turned red: show a created count from the plan and not from the file; trust a `running` file with no recent write; drop a `rate_limit` file whose `resumeAt` is null; accept a file of another digest; export a stale mark as current.

## Done when

- [ ] `bun run check` exits 0
- [ ] `bun test test/requests.test.ts test/applied.test.ts test/applied-page.test.ts` exits 0 and its summary has no `fail`
- [ ] `bun test test/journeys/applied.test.ts` exits 0 with Chrome installed
- [ ] `bun test test/applied.test.ts -t 'applied_time_is_whole_seconds_z' 2>&1 | grep -cE '^ *1 pass'` prints `1` (the one test of this task named `applied_time_is_whole_seconds_z`; it prints `0` when the test is absent)
- [ ] `bun test test/requests.test.ts -t 'the_export_names_keys_and_the_plan_digest' 2>&1 | grep -cE '^ *1 pass'` prints `1` (the one test of this task named `the_export_names_keys_and_the_plan_digest`; it prints `0` when the test is absent)
- [ ] `mise run check` exits 0

## Out of scope

- Running or scheduling `taskrock apply` from the app.
- Reading GitHub: the app calls no GitHub API.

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
