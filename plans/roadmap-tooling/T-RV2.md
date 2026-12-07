+++
key = "T-RV2"
title = "Load a draft through `taskrock check --json` and serve it on 127.0.0.1"
type = "Task"
repo = "tailrocks/taskrock-review"
parent = "E-REVIEW"
blocked_by = ["T-RVCI", "O-TAG70"]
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

`bun src/cli.ts <draft folder>` runs `taskrock check <folder> --json`, parses the output once with zod, serves it at `GET /api/draft`, serves the static app, and runs the check again when a file of the draft changes. Output of another schema is refused with a clear message. A CI job proves the parser against the released `taskrock`.

## Decisions already made

- `src/shared/draft-schema.ts`: zod schemas and `export type Report`. The shape is the schema 1 of `taskrock` 0.7.0: top level `schema` (the literal 1), `ok`, `plan` (`id`, `repo`, `project`, `portfolio`, `milestone`, `milestones[]` of `{title, description, wave}`), `issues[]` (`key`, `file`, `type` as the enum Initiative, Epic, Task, Bug, Feature, `title`, `repo`, `project`, `parent`, `blocked_by`, `milestone`, `wave`, `routing` with the eight keys, `size`, `builds`, `sections[]` of `{heading, body}`, `hash` matching `^sha256:[0-9a-f]{64}$`), `findings[]` of `{file, key, message}`. Optional values are `.nullable()`. Unknown keys are ignored, so an added key does not break the parser. `export function parseReport(text: string): Report` throws `ReportError` with one of these messages: `taskrock check printed text that is not JSON`; `taskrock-review reads taskrock check --json schema 1, and this output has schema <n>. Update taskrock-review or taskrock`; or the first zod issue as `<path>: <message>`. `schema` is read before the rest.
- `src/server/draft.ts`: `export type DraftState = { kind: "ok"; report: Report } | { kind: "findings"; report: Report } | { kind: "error"; message: string }`; `export type Runner = (args: readonly string[], signal: AbortSignal) => Promise<{ code: number; stdout: string; stderr: string }>`; `export class DraftSource { constructor(folder: string, run?: Runner); start(): Promise<void>; state(): DraftState; version(): number; stop(): void }`. The default `Runner` spawns `taskrock` with `Bun.spawn` and kills it on abort.
  - Exit code 0 with JSON is `ok`; exit code 1 with JSON is `findings`; exit code 1 with no JSON (a draft that does not parse prints `error: ...` on standard error) and any other exit code is `error` with the standard error text; a missing `taskrock` is `error` with `taskrock is not on PATH`.
  - `fs.watch(folder, { recursive: true })`; paths with a `.review` segment are ignored; changes are debounced by 300 ms; at most one run is in flight, and a change during a run starts exactly one more run after it (the latest wins). `version()` goes up when a run finishes with a state that differs from the previous one. `stop()` aborts the run and closes the watcher.
- `src/server/serve.ts`: `export function startServer(options: { draft: DraftSource; host: "127.0.0.1"; port: number; folder: string }): Bun.Server`. Routes: `GET /` and `/index.html` serve `public/index.html`; `/app.css` serves `public/app.css`; `/app.js` is `Bun.build` of `src/app/main.ts` for the browser, cached until a file of `src/` changes; `GET /api/draft` answers `{ "version": <n>, "state": <DraftState> }`; `GET /api/info` answers `{ "folder": <absolute path>, "taskrock": <output of taskrock --version> }`; anything else is `404` with `{"error":"not found"}`. Every response has `cache-control: no-store`.
- `src/cli.ts` (the `bin` file, first line `#!/usr/bin/env bun`): `taskrock-review <draft folder> [--port <n>]`. A missing argument prints the line `usage: taskrock-review <draft folder> [--port <n>]` to standard error and exits 2. A folder that does not exist (`no such folder: <path>`) and `taskrock` missing from `PATH` (`Bun.which`; `taskrock is not on PATH`) each print one line to standard error and exit 2. The port starts at `--port` or 4173 and goes up to 49 more when it is in use. It prints `taskrock-review: http://127.0.0.1:<port>/`. SIGINT and SIGTERM call `draft.stop()` and `server.stop()` and exit 0.
- Fixtures: `fixtures/draft-good/` is a copy of `crates/taskrock/fixtures/draft-good` of `taskrock` at the tag `v0.7.0`; `fixtures/draft-good.check.json` is the output of `taskrock check fixtures/draft-good --json` of that version; `.taskrock-version` holds `0.7.0`.
- CI: add the job `contract` to `.github/workflows/ci.yml`: it downloads the Linux release of the version in `.taskrock-version` with `gh release download v<version> -R tailrocks/taskrock -p 'taskrock-x86_64-unknown-linux-musl.tar.gz'` (inspect the archive for the path of the binary), puts `taskrock` on `PATH`, and runs `taskrock check fixtures/draft-good --json | diff - fixtures/draft-good.check.json`. `Required` needs it too.
- Tests, in `test/`: `draft-schema.test.ts` (the fixture parses; `schema: 2` gives the exact message; a missing `hash` gives a path message; an extra key is accepted; text that is not JSON gives its message); `draft-source.test.ts` with a fake `Runner` (ok, findings, error with standard error text, missing binary, a change starts one more run, three quick changes start one more run, `stop` aborts the run in flight); `serve.test.ts` (`Bun.serve` on port 0: `GET /api/draft` has `state.kind`, `GET /api/info`, a 404).

## Steps

1. Copy the fixtures from the `taskrock` release.
2. Write the tests.
3. Write `draft-schema.ts`, `draft.ts`, `serve.ts`, `cli.ts`.
4. Add the `contract` job.
5. Run the Done when commands.
6. List in the pull request each mutation and the test it turned red: accept schema 2; two runs in flight; ignore `.review` changes less.

## Done when

- [ ] `bun run check` exits 0
- [ ] `bun src/cli.ts /nonexistent-folder` exits 2, and `bun src/cli.ts` exits 2
- [ ] `( bun src/cli.ts fixtures/draft-good --port 4190 & P=$!; for i in $(seq 50); do curl -sf http://127.0.0.1:4190/api/draft > /dev/null && break; sleep 0.2; done; curl -s http://127.0.0.1:4190/api/draft | jq -e '.state.kind == "ok" and (.state.report.issues | length) == 4'; S=$?; kill $P; exit $S )` exits 0
- [ ] `taskrock check fixtures/draft-good --json | diff - fixtures/draft-good.check.json` exits 0 with no output
- [ ] `gh run list -R tailrocks/taskrock-review --workflow ci.yml --branch feat/issue-<number of this issue> --limit 1 --json conclusion --jq '.[0].conclusion'` prints `success`

## Out of scope

- Marks, the model and any view.
- Reading front matter or Markdown from the draft folder: only `check --json`.
