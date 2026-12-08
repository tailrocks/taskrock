+++
key = "T-RV2"
title = "One SnapshotSource: load a draft through `taskrock check --json` and serve it"
type = "Task"
parent = "E-REVIEW"
blocked_by = ["T-RV1", "T-JSON"]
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

`bun src/cli.ts <draft folder>` runs `taskrock check <folder> --json`, parses the document once with zod, and serves one snapshot (version, report, hashes) that the browser, the marks API and later the preview all read. One watcher owns the folder, one run is in flight, and the browser learns of a new version without polling the whole document.

## Decisions already made

- Package root: `packages/taskrock-review/` of `tailrocks/taskrock`. Every relative path below is relative to it and every command runs in it. `taskrock` means the binary of this checkout: run `cargo build --locked -p taskrock` once at the repository root and put `<repository root>/target/debug` first on `PATH`. The tests find the binary through `test/helpers/taskrock.ts`, and the environment variable `TASKROCK_BIN` overrides its path.
- The prototype is the commit with the subject `chore(review): import the review page prototype` (find it with `git log --grep '^chore(review): import the review page prototype' --format=%H main`). It holds the review page of the roadmap session in the layout of its snapshot: flat `src/`, `server/`, `test/` and `scripts/`. Read a file with `git show <that commit>:packages/taskrock-review/<path>`. A task ports from it: copy a file, adapt it to the types of this package and split it when it is over 400 lines. A behavior that a test of the prototype checks must still be checked by a test of this package; the task names those tests.
- Why one source: the plan drafts had a `DraftSource` and a `PreviewSource` with two watchers and two versions, so a preview could come from build N+1 while marks bound to build N. There is one `SnapshotSource`, it owns `{version, state}`, and every reader gets both from the same run.
- `src/shared/report-schema.ts`: zod schemas and `export type Report` for schema 1 of `taskrock check --json` as the task `check --json` defines it: top level `schema` (the literal 1), `ok`, `complete`, `plan` (`id`, `repo`, `project`, `portfolio`, `milestone`, `milestones[]` of `{title, description}`, `hash`, `digest`, `summary`), `issues[]` (`key`, `file`, `type` as the enum Initiative, Epic, Task, Bug, Feature, `title`, `repo`, `project`, `parent`, `blocked_by`, `milestone`, `routing` with the eight keys, `sections[]` of `{heading, body}`, `hash` matching `^sha256:[0-9a-f]{64}$`), `findings[]` of `{file, key, rule, severity, message}`. Keys that later tasks add (`wave`, `size`, `builds`, `story`) are optional and `.nullable()`; unknown keys are ignored, so an added key does not break the parser. `export function parseReport(text: string): Report` throws `ReportError` with one of: `taskrock check printed text that is not JSON`; `taskrock-review reads taskrock check --json schema 1, and this output has schema <n>. Update taskrock-review or taskrock`; or the first zod issue as `<path>: <message>`. `schema` is read before the rest. Branded types: `IssueKey`, `ContentHash` (`sha256:` and 64 hex digits).
- `src/server/snapshot.ts`:
  ```ts
  export type SnapshotState = { kind: "ok" | "findings"; report: Report } | { kind: "error"; message: string };
  export interface Snapshot { readonly version: number; readonly state: SnapshotState; readonly at: number }
  export type Runner = (args: readonly string[], signal: AbortSignal) => Promise<{ code: number; stdout: string; stderr: string }>;
  export class SnapshotSource { constructor(folder: string, run?: Runner); start(): Promise<void>; current(): Snapshot; wait(after: number, signal: AbortSignal): Promise<Snapshot | null>; stop(): Promise<void> }
  ```
  The default `Runner` spawns `taskrock` (`taskrockBin()` of `test/helpers/taskrock.ts`, moved to `src/server/taskrock-bin.ts` and imported by the helper) with `Bun.spawn`, passes the signal and kills the child on abort. Exit 0 with a document is `ok`; exit 1 with a document is `findings` (the document says `complete` false when a file did not parse: a parse fault is a finding, never a missing document); exit 1 with no document, and any other exit code, is `error` with the standard error text; a missing binary is `error` with `taskrock is not on PATH`.
  - One watcher: `fs.watch(folder, { recursive: true })`, paths with a `.review` segment ignored, changes debounced by 300 ms, at most one run in flight; a change during a run starts exactly one more run after it (the latest wins). `version` goes up by one when a run ends with a document whose `plan.digest`, findings or state differ from the previous one. `wait(after, signal)` resolves with the current snapshot when `version > after`, with `null` after 25 seconds or when `signal` aborts. `stop()` aborts the run and closes the watcher and resolves when the child has ended.
- `src/server/serve.ts`: `export function startServer(o: { snapshot: SnapshotSource; port: number; folder: string }): Bun.Server` on `127.0.0.1` only. Routes: `GET /`, `/index.html`, `/app.css` and `/app.js` (`Bun.build` of `src/app/main.ts` for the browser, cached until a file of `src/` changes, as the prototype's dev site does; the production build of `scripts/build.ts` with hashed names and an immutable cache, as the prototype's `builtSite`); `GET /api/snapshot` answers `{ version, state }` where the report carries no `sections` (they load per issue), with `ETag: "v<version>"`, `304` on a match and gzip when the request accepts it (port `acceptsGzip` and the validators of the prototype: `gzip;q=0` gets the plain body, the gzip body has a weak validator); `GET /api/snapshot/wait?after=<n>` answers like `/api/snapshot` when the version is newer, else `204` after 25 seconds; `GET /api/issue/<key>/sections` answers the sections of one issue with `ETag` equal to its `hash`, 404 for an unknown key; `GET /api/info` answers `{ folder, taskrock }` (the absolute folder and the output of `taskrock --version`). Anything else is 404 with `{"error":"not found"}`. Every response has `cache-control: no-store` except the hashed files. The safety rules of the next task (hosts, origins, headers) wrap this handler; this task writes the handler as one `fetch` function `(req: Request) => Promise<Response>` so the next task can wrap it and the tests can call it without a socket.
- `src/cli.ts` (replaces the stub): `taskrock-review <draft folder> [--port <n>]`. A missing argument prints `usage: taskrock-review <draft folder> [--port <n>]` to standard error and exits 2. A folder that does not exist (`no such folder: <path>`) and a missing `taskrock` (`taskrock is not on PATH`) each print one line and exit 2. The port starts at `--port` or 4173 and goes up to 49 more when it is in use. It prints `taskrock-review: http://127.0.0.1:<port>/`. Shutdown: SIGINT and SIGTERM call, in this order, `snapshot.stop()`, the marks flush (later tasks add their steps to the same function `shutdown`), `server.stop()`, and exit 0; a second signal exits 1 at once.
- The old prototype features that move here from `server/data.ts` and `server/app.ts`: the gzip-once-per-version cache, the ETag handling, the stamp of a built file by mtime, size and inode, and the readable start-up errors for a missing or broken build manifest. Their tests move with them (port the cases named "the boot data is gzipped, has an ETag and answers 304; it carries no sections", "gzip;q=0 and identity get the plain body; gzip gets a weak ETag; both validators revalidate", "a replaced file with the same mtime and size is still seen when its identity changes", and the four cases of `test/prod.test.ts`).
- Fixtures: `fixtures/draft-good/`, `fixtures/draft-parse-bad/`, `fixtures/draft-good.check.json` and `fixtures/draft-parse-bad.check.json` are copies of `crates/taskrock/fixtures/draft-good`, `draft-parse-bad`, `draft-json/expected.json` and `draft-json/expected-bad.json`. `test/fixtures-sync.test.ts` fails when a copy differs from its original byte for byte, so a pull request that changes the core's output or one of those fixtures updates the copies with `cp -R` in the same change. `test/contract.test.ts` runs the real binary on both folders and diffs its output with the two `.check.json` files. Fixtures that only the package owns (`draft-roadmap`, `preview`) are not diffed: a test requires them to be `ok` and `complete`.
- Tests, in `test/`: `report-schema.test.ts` (the fixture parses; `schema: 2` gives the exact message; a missing `hash` gives a path message; an extra key is accepted; text that is not JSON gives its message; `complete: false` parses); `snapshot.test.ts` with a fake `Runner` (ok, findings, an incomplete document is `findings`, error with standard error text, missing binary, a change starts one more run, three quick changes start one more run, `stop` aborts the run in flight and resolves, `wait` returns on a new version, returns `null` on abort, version does not move when the document is equal); `serve.test.ts` (calls the `fetch` function: `/api/snapshot` has `state.kind` and no sections, 304 on `If-None-Match`, `/api/issue/T01/sections`, `/api/info`, a 404); `shutdown.test.ts` (spawn `bun src/cli.ts fixtures/draft-good --port 4190`, wait for the URL line, send SIGINT, exit code 0 within 3 seconds and the port is free; with the real `taskrock` and a run that sleeps, no child remains).

## Steps

1. Write the fixtures and the failing tests.
2. Port the static serving and gzip code from the prototype's `server/app.ts` and `server/data.ts` into `serve.ts`.
3. Write `report-schema.ts`, `snapshot.ts`, `serve.ts`, `cli.ts`.
4. Run the Done when commands.
5. List in the pull request each mutation and the test it turned red: accept schema 2; two runs in flight; ignore `.review` changes less; bump the version for an equal document; skip the abort on stop.

## Done when

- [ ] `bun run check` exits 0
- [ ] `bun src/cli.ts /nonexistent-folder` exits 2, and `bun src/cli.ts` exits 2
- [ ] `( bun src/cli.ts fixtures/draft-good --port 4191 & P=$!; for i in $(seq 50); do curl -sf http://127.0.0.1:4191/api/snapshot > /dev/null && break; sleep 0.2; done; curl -s http://127.0.0.1:4191/api/snapshot | jq -e '.state.kind == "ok" and (.state.report.issues | length) == 4 and (.state.report.issues[0] | has("sections") | not)'; S=$?; kill $P; exit $S )` exits 0
- [ ] `bun test test/contract.test.ts test/snapshot.test.ts test/shutdown.test.ts` exits 0 and its summary has no `fail`
- [ ] `mise run check` exits 0

## Out of scope

- Marks, hosts and origins, headers (the next tasks), the model and any view.
- Reading front matter or Markdown from the draft folder: only `check --json`.
