+++
key = "T-PV11"
title = "The system view: context, containers and messages"
type = "Task"
parent = "E-PREVIEW"
blocked_by = ["T-PV7"]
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

`#/system` shows the services, stores and sources as a context diagram of about 15 nodes, `#/service/<name>` shows one service with its databases, proto packages, jobs and sources, and a third level lists its RPCs with their reads and writes. Edges read as sentences.

## Decisions already made

- Package root: `packages/taskrock-review/` of `tailrocks/taskrock`. Every relative path below is relative to it and every command runs in it. `taskrock` means the binary of this checkout: run `cargo build --locked -p taskrock` once at the repository root and put `<repository root>/target/debug` first on `PATH`. The tests find the binary through `test/helpers/taskrock.ts`, and the environment variable `TASKROCK_BIN` overrides its path.
- Routes: `Route` gets `{ kind: "system"; params: { level: "context" | "containers" | "messages"; asOf: string | null } }` and `{ kind: "service"; name: string; params: { level: "containers" | "messages"; asOf: string | null } }`. `asOf` is a wave number written in digits (`3`); with it, every artefact whose `firstWave` is later than that wave is dashed, and a value that is not a wave of the draft is not-found. Parsed with zod; an unknown service is not-found.
- `src/app/system/model.ts` (pure): `systemModel(preview: Preview): SystemModel`. Nodes: services (`svc:`), databases, sources and UI. Edges: `reads`, `writes`, `calls`, `resolves`, `feeds` between nodes, derived from the RPC and job lineage; the labels are the verbs `reads`, `writes`, `calls`, `resolves via`, `feeds`. A service node carries its counts (`12 tables · 9 RPCs`) and the wave in which it first exists (a ring in that wave's hue and the wave number as text).
- Layout with the same ELK helper as the ER view (`layoutGraph`, shared in `src/app/layout/elk.ts`; move it there from `db/layout.ts` in this task and update the ER view). At most 12 nodes open first, then `Show <n> more`. A search box filters nodes by name. A legend panel lists the node and edge types with counts.
- The toggle with three positions `Context | Containers | Messages` is three links. The `Messages` level lists the RPCs of one service as rows with `reads` and `writes` chips that link to the ER view and `calls` chips that link to the lineage view (the next tasks add those pages; until then the chips point at `#/db/...` and `#/lineage/...` hashes that show not-found).
- The breadcrumb and the mini journey show where you are. A catalog-wide force-directed graph is not drawn.
- Tests, in `test/system-model.test.ts` and `test/system-view.test.ts`: the model of the fixture has the identity service, the gateway, the database `identity`, the sources `kratos` and `clickhouse` and the right verbs; counts; `asOf` dashes later artefacts (and none with `asOf` null); more than 12 nodes show 12 and a button; the search filter; `parseHash` round trips `level` and `asOf`; unknown service not-found.
- `scripts/shoot-map.ts` shoots `#/system`, `#/service/identity-service` and `#/service/identity-service?level=messages` at three widths and two schemes.

## Steps

1. Write the tests.
2. Move the ELK helper to `src/app/layout/elk.ts`.
3. Write `system/model.ts`.
4. Write the views and the routes.
5. Add the shots.
6. Run the Done when commands.
7. List in the pull request each mutation and the test it turned red: ignore `asOf`; count a job as an RPC; draw all nodes at once.

## Done when

- [ ] `mise exec -- bun run check` exits 0
- [ ] `bun test test/system-model.test.ts test/system-view.test.ts` exits 0 and its summary has no `fail`
- [ ] `( mise exec -- bun src/cli.ts fixtures/preview --port 4202 & P=$!; for i in $(seq 100); do curl -sf http://127.0.0.1:4202/api/snapshot | jq -e '.preview.kind == "ready"' > /dev/null && break; sleep 0.3; done; bun scripts/shoot-map.ts http://127.0.0.1:4202/ "$(mktemp -d)"; S=$?; kill $P; exit $S )` exits 0
- [ ] `test "$(git ls-files src/app/layout/elk.ts | wc -l | tr -d ' ')" = 1 && git ls-files src/app/db | grep -c elk` prints `0` (the helper is tracked at its new path first; on an empty folder the first part fails and nothing prints)

## Out of scope

- The explorers and lineage.
- A force-directed graph of the whole catalog.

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
