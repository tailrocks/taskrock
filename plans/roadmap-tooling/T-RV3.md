+++
key = "T-RV3"
title = "Store marks in `.review/marks.json`, tied to the hash of each issue"
type = "Task"
repo = "tailrocks/taskrock-review"
parent = "E-REVIEW"
blocked_by = ["T-RV2"]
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

The server stores one mark for each issue in `<draft>/.review/marks.json`, with the hash the issue has when the mark is saved. A mark whose hash differs from the current hash of the issue is stale. The file is the one that `taskrock apply --marks` reads.

## Decisions already made

- File, schema 1: `{"schema": 1, "plan": "<plan id>", "marks": {"<key>": {"status": "approved" | "change" | "question", "hash": "sha256:...", "comment": "", "at": "<ISO 8601 UTC>"}}}`.
- `src/shared/marks-schema.ts`: zod `MarksFile` and `Mark` (`comment` at most 10,000 characters), and `export function markState(mark: Mark | undefined, current: { readonly hash: string }): "unmarked" | "approved" | "change" | "question" | "stale"`. A mark whose hash differs is `stale` whatever its status.
- `src/server/marks.ts`: `export class MarksStore { constructor(path: string); read(): Promise<MarksFile | null>; put(plan: string, key: string, mark: Mark): Promise<void>; remove(key: string): Promise<void>; flush(): Promise<void> }`.
  - Every write goes through one promise chain, so there is one writer; it reads the file, changes it in memory, writes a temp file in the same folder (`marks.json.<pid>.<uuid>.tmp`) and renames it over `marks.json`. It creates `.review/` when it is missing.
  - A file whose `plan` differs from the draft's makes `put` fail with `PlanMismatch` (`the marks file is for plan <x>, not <id>`); an invalid file makes it fail with `InvalidMarks` (`marks.json is invalid: <issue>. Fix or delete it`). The store never overwrites either.
  - `flush()` resolves when the chain is empty.
- API in `src/server/serve.ts`:
  - `GET /api/marks` answers `{ "plan": <id>, "marks": {...} }` (empty marks when the file is missing), or 409 with the message of `PlanMismatch` or `InvalidMarks`.
  - `PUT /api/marks/<key>` takes `{ "status": ..., "comment": ... }` (zod). The server takes the `hash` of the issue from the current `DraftState` and `at` from the clock; a `hash` in the body is ignored. It answers 409 `the draft does not parse; no mark can be saved` when the state is `error`, 404 for a key that is not in the draft, 400 for a bad body, 413 above 64 KiB, and otherwise 200 with the saved mark.
  - `DELETE /api/marks/<key>` answers 204.
- Local-server safety, for every route: a request whose `Host` header is not `127.0.0.1:<port>` or `localhost:<port>` gets 403 (this stops DNS rebinding); a `PUT` or `DELETE` that has an `Origin` header that is not `http://<host>:<port>` of the same server gets 403.
- `src/cli.ts` creates the store at `<folder>/.review/marks.json` and calls `flush()` before it exits on SIGINT or SIGTERM.
- Tests, in `test/marks.test.ts` and `test/marks-api.test.ts` (use a `Scratch`-like folder made with `fs.mkdtemp` and removed in `afterEach`): twenty concurrent `put` calls for twenty keys keep all twenty marks and leave no `.tmp` file; `put` replaces the mark of one key; `markState` for an absent mark, a matching approved mark, a matching `change` mark and a mark with another hash; a file for another plan gives 409 and stays byte for byte as it was; an invalid file gives 409 and stays; the hash in the saved mark is the one of the draft state and not the one in the body; a draft state that changes after the save makes `markState` return `stale`; `PUT` on an unknown key gives 404; on a draft in `error` state gives 409; a bad `Host` gives 403; a foreign `Origin` on `PUT` gives 403; a body over 64 KiB gives 413.
- Contract with the core: a test reads `fixtures/draft-good.check.json`, saves an approved mark for each key through the API, and asserts that `marks.json` equals `{schema: 1, plan: "holla-csv", marks: {...}}` with each `hash` equal to the `hash` of that issue in the fixture.

## Steps

1. Write the tests.
2. Write `marks-schema.ts` and `marks.ts`.
3. Add the routes and the two safety checks to `serve.ts`.
4. Wire the store in `cli.ts`.
5. Run the Done when commands.
6. List in the pull request each mutation and the test it turned red: trust the body's hash; write in place with no rename; skip the Host check.

## Done when

- [ ] `bun run check` exits 0
- [ ] `bun test test/marks.test.ts test/marks-api.test.ts` exits 0 and its summary has no `fail`
- [ ] `( bun src/cli.ts fixtures/draft-good --port 4191 & P=$!; for i in $(seq 50); do curl -sf http://127.0.0.1:4191/api/draft > /dev/null && break; sleep 0.2; done; curl -s -X PUT -H 'content-type: application/json' -d '{"status":"approved","comment":""}' http://127.0.0.1:4191/api/marks/T01 | jq -e '.status == "approved" and (.hash | startswith("sha256:"))'; S=$?; kill $P; exit $S )` exits 0
- [ ] `( bun src/cli.ts fixtures/draft-good --port 4192 & P=$!; for i in $(seq 50); do curl -sf http://127.0.0.1:4192/api/draft > /dev/null && break; sleep 0.2; done; curl -s -o /dev/null -w '%{http_code}' -H 'Host: evil.example' http://127.0.0.1:4192/api/draft; S=$?; kill $P; exit $S )` prints `403`

## Out of scope

- The marks in the browser.
- Reading the marks in `taskrock apply` (done in the tool).
