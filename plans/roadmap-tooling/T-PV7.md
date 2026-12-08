+++
key = "T-PV7"
title = "The preview inside the SnapshotSource: one version, one build at a time, clean shutdown"
type = "Task"
parent = "E-PREVIEW"
blocked_by = ["T-PV6"]
milestone = "v0.8.0"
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

The `SnapshotSource` of the review app also builds the `Preview` (artefacts, edges, lineage, findings) from the same run and the same version as the report, so the preview a reviewer sees and the hashes that marks bind to always come from one snapshot. A change of the draft or of `_shared` starts one build after 300 ms of quiet; a change during a build drops its result and starts one more; shutdown aborts the build and its `buf` child.

## Decisions already made

- Package root: `packages/taskrock-review/` of `tailrocks/taskrock`. Every relative path below is relative to it and every command runs in it. `taskrock` means the binary of this checkout: run `cargo build --locked -p taskrock` once at the repository root and put `<repository root>/target/debug` first on `PATH`. The tests find the binary through `test/helpers/taskrock.ts`, and the environment variable `TASKROCK_BIN` overrides its path.
- The preview is the third source of `payloadHash` (`src/server/snapshot.ts`, task `One SnapshotSource`): its argument is the preview state (`kind` and, when ready, the `draftHash`), so `version` goes up when a build starts, ends or fails, and a change of a schema file bumps it (`a_change_of_a_schema_file_bumps_the_version`).
- There is no second source, watcher or version. `Snapshot` (`T-RV2`) gets `preview: PreviewState` with `type PreviewState = { kind: "building" } | { kind: "ready"; preview: Preview } | { kind: "error"; message: string } | { kind: "off" }` (`off` when the draft has no `_shared` schema files). The report is available at once; the preview is attached to the same `version` when ready. A new run aborts the build in flight through its own `AbortController` and awaits the end of its child processes before the next build starts.
- `GET /api/snapshot` carries `preview: { kind }` only; `GET /api/preview?version=<n>` answers the `Preview` (serialised with a replacer that turns `Map` into an array of entries; parsed in the browser by `src/shared/preview-schema.ts`) with `ETag: "<draftHash>"`, `304` on a match, `409` when `<n>` is not the current version, and `building` while a build runs. It never builds; it only reads.
- Shutdown (the `shutdown` function of `src/cli.ts`): `snapshot.stop()` (aborts the run, the build and every child, and resolves when they ended), then the marks flush, then `server.stop()`. A second signal exits 1 at once.
- The `Preview` is generated and never written into the draft folder.
- Tests, in `test/snapshot-preview.test.ts` with an injected `build` and a fake clock: two edits within 300 ms give one build; an edit during a build gives exactly one more build and the first result is never served; the preview of version N is never attached to version N+1; the ETag equals the `draftHash`; `If-None-Match` gives 304; a request for an old version is 409; `stop()` aborts a build that never ends and resolves within 1 second; with the real runner and `sleep 30` as the child, no child remains after `stop()`. `test/shutdown.test.ts` (extend): SIGINT during a build exits 0 within 3 seconds and the port is free.

## Steps

1. Write the tests.
2. Add `preview` to `Snapshot`, the build step and the route.
3. Run the Done when commands.
4. List in the pull request each mutation and the test it turned red: serve the stale result; two builds at once; skip the abort on stop; keep a second version counter.

## Done when

- [ ] `mise exec -- bun run check` exits 0
- [ ] `( mise exec -- bun src/cli.ts fixtures/preview --port 4199 & P=$!; for i in $(seq 100); do curl -sf http://127.0.0.1:4199/api/snapshot | jq -e '.preview.kind == "ready"' > /dev/null && break; sleep 0.3; done; V=$(curl -s http://127.0.0.1:4199/api/snapshot | jq .version); curl -si "http://127.0.0.1:4199/api/preview?version=$V" | grep -ci '^etag: "sha256:'; kill -INT $P; wait $P; echo exit=$? )` prints `1` and then `exit=0`
- [ ] `bun test test/snapshot-preview.test.ts test/shutdown.test.ts` exits 0 and its summary has no `fail`
- [ ] `mise run check` exits 0

## Out of scope

- Static export (a later task).
- Any view.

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
