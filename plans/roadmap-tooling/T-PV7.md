+++
key = "T-PV7"
title = "The preview server: one build at a time, latest wins, clean shutdown"
type = "Task"
repo = "tailrocks/taskrock-review"
parent = "E-PREVIEW"
blocked_by = ["T-PV6"]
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

The server owns one current `Preview`. A change to the draft or to `_shared` starts one build after 300 ms of quiet; a change during a build drops its result and starts one more; `GET /api/preview` serves the result with an ETag. On SIGINT or SIGTERM the server stops the watcher, aborts the build in flight and its `buf` child, flushes the marks queue, and exits.

## Decisions already made

- `src/server/preview.ts`: `export class PreviewSource { constructor(folder: string, build: (signal: AbortSignal) => Promise<Preview>); start(): Promise<void>; current(): PreviewState; version(): number; stop(): Promise<void> }` with `export type PreviewState = { kind: "building" } | { kind: "ready"; preview: Preview } | { kind: "error"; message: string }`. The default `build` is `loadPreview` of the previous task.
- Watching: `fs.watch(folder, { recursive: true })`, ignoring paths with a `.review` segment; debounce 300 ms; at most one build in flight. A change during a build marks it stale: when it ends, its result is dropped, and one more build starts (the latest wins). Each build gets its own `AbortController`; `stop()` aborts the current one and awaits the end of its child processes.
- API: `GET /api/preview` answers 200 with `{ "version", "state" }` and the header `ETag: "<draftHash>"` when the state is `ready`, 304 when `If-None-Match` equals that ETag, and 200 with `state.kind` `building` while a build runs. The `Preview` is serialised with a replacer that turns `Map` into an array of entries; the browser parses it with a zod schema in `src/shared/preview-schema.ts` that holds the same shape. `GET /api/preview` never builds; it only reads the current state.
- `src/cli.ts`: the serve path creates a `PreviewSource` next to the `DraftSource`, and on SIGINT or SIGTERM runs `previewSource.stop()`, `draft.stop()`, `marks.flush()` and `server.stop()` in that order, then exits 0. A second signal exits 1 at once.
- The `Preview` is generated and never written to the draft folder.
- Tests, in `test/preview-source.test.ts` with an injected `build` and a fake clock (`Bun` fake timers or an injected `delay`): two edits within 300 ms give one build; an edit during a build gives exactly one more build and the first result is never served; the ETag equals the `draftHash`; `If-None-Match` gives 304; `stop()` aborts a build that never ends and resolves within 1 second; with the real runner and `sleep 30` as the child, no child remains after `stop()`. In `test/shutdown.test.ts`: spawn `bun src/cli.ts fixtures/preview --port 4198`, wait for the URL line, send SIGINT, assert exit code 0 within 3 seconds and that the port is free.

## Steps

1. Write the tests.
2. Write `preview.ts` and `preview-schema.ts`.
3. Add the route and the ETag.
4. Change the shutdown in `cli.ts`.
5. Run the Done when commands.
6. List in the pull request each mutation and the test it turned red: serve the stale result; two builds at once; skip the abort on stop.

## Done when

- [ ] `mise exec -- bun run check` exits 0
- [ ] `( mise exec -- bun src/cli.ts fixtures/preview --port 4199 & P=$!; for i in $(seq 100); do curl -sf http://127.0.0.1:4199/api/preview | jq -e '.state.kind == "ready"' > /dev/null && break; sleep 0.3; done; curl -si http://127.0.0.1:4199/api/preview | grep -ci '^etag: "sha256:'; kill -INT $P; wait $P; echo exit=$? )` prints `1` and then `exit=0`
- [ ] `bun test test/preview-source.test.ts test/shutdown.test.ts` exits 0 and its summary has no `fail`

## Out of scope

- Static export (a later task).
- Any view.
