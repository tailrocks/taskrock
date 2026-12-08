+++
key = "T-PV4"
title = "The lineage files and `buildPreview`"
type = "Task"
parent = "E-PREVIEW"
blocked_by = ["T-PV2", "T-PV3"]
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

The package reads `_shared/services/*.toml`, `sources.toml` and `review.toml` (the `estimate.toml` reader is `src/adapters/estimate.ts`, already part of the snapshot), and a pure function `buildPreview` joins the draft report, the artefacts and the lineage into one `Preview`: artefacts, edges, the wave in which each artefact first exists, and the hash of the draft.

## Decisions already made

- Package root: `packages/taskrock-review/` of `tailrocks/taskrock`. Every relative path below is relative to it and every command runs in it. `taskrock` means the binary of this checkout: run `cargo build --locked -p taskrock` once at the repository root and put `<repository root>/target/debug` first on `PATH`. The tests find the binary through `test/helpers/taskrock.ts`, and the environment variable `TASKROCK_BIN` overrides its path.
- `src/adapters/lineage.ts`: parse each file with `Bun.TOML.parse` and zod, and return the typed values; a bad file is a finding `lineage-file` (error) with the file and the zod path. The files:
  - `services/<name>.toml`: `service` (string), `repo` (`owner/name`), `database` (`{ engine: "postgres" | "clickhouse", name, dir }`, optional), `proto` (array of package names, optional), `[rpc."<package>.<Service>/<Method>"]` tables with `reads`, `writes` (table names in the service's database, or full artefact ids) and `calls` (artefact ids such as `src:kratos`, `svc:price-service`), `[job.<name>]` with the same three keys, and `[graphql."<Type>.<field>"]` with `via` (array of `rpc:` ids) and `gateway-local` (boolean, default false), and `[ui."<route>"]` with `queries` (array of `gql:` ids).
  - `sources.toml`: `[source.<id>]` with `kind` (`chain-node`, `clickhouse`, `service`, `dataset`, `external`).
  - `review.toml` (optional): `[proto] against` (a buf input) and `[rules] tenant_column` (a column name).
- `src/model/preview.ts`: the `Edge` and `Relation` types (`fk`, `reads`, `writes`, `calls`, `resolves`, `queries`, `feeds`, `builds`) and `Preview = { schema: 1; plan: string; draftHash: string; artefacts: ReadonlyMap<ArtefactId, Artefact>; edges: readonly Edge[]; firstWave: ReadonlyMap<ArtefactId, Wave>; findings: readonly Finding[] }`.
- `src/model/build-preview.ts`: `export function buildPreview(report: Report, shared: SharedInputs): Preview` is pure (no I/O). `SharedInputs` holds the parsed artefacts, the lineage values and a content hash of every shared file.
  - Edges: `fk` from each foreign key; `reads` and `writes` from the service files (a bare table name resolves in the service's database); `calls`; `resolves` from `via`; `queries` from `ui`; `feeds` from a source of kind `clickhouse` to the tables of that engine; `builds` from a task key to each artefact named by its `builds` (`<path>` gives every table of a SQL file, `<path>#Service.Method` an RPC, `#Message` a message, `#Type.field` a field).
  - `firstWave(artefact)`: the smallest `wave` of the tasks that build it (`wave` of an issue as `check --json` prints it); an artefact with no builder has none.
  - `draftHash`: `sha256:` of the text of `check --json` and the paths and bytes of every file of `_shared` in sorted order.
  - A name that does not resolve becomes no edge here; the rules of the next tasks report it.
- Fixture: add to `fixtures/preview/_shared/`: `services/identity-service.toml` (repo, database `identity` with dir `sql/identity`, proto `chainargos.identity.v1`, an RPC `CreateSession` that reads `tenant`, writes `session`, calls `src:kratos`), `services/platform-gateway.toml` (`[graphql."Mutation.createSession"] via = ["rpc:chainargos.identity.v1.SessionService/CreateSession"]`, and `[graphql."Query.viewer"] gateway-local = true`), `sources.toml` (`kratos` external, `clickhouse`), `estimate.toml` (start `2026-12-09`, target `2026-12-31`, hours XS 1, S 3, M 8, L 16, XL 32, `agent_hours_per_day = 16`, scenarios fast 0.7, plan 1.0, slow 1.6, lanes default 1, owner default_days 1 and `no_work` `["2026-12-25"]`) and `review.toml`.
- Tests, in `test/lineage.test.ts` and `test/build-preview.test.ts` (objects built by hand, no files): a service file parses; a bad `kind` gives `lineage-file` with the path; `reads = ["tenant"]` becomes an edge `rpc -> pg:identity.tenant`; `builds` with a file gives one edge for each table of that file; a symbol gives one RPC edge; `firstWave` is the smallest wave of two builders; an artefact with no builder has none; `draftHash` changes when a shared file changes by one byte and when `check --json` changes, and does not change when the order of the inputs does.

## Steps

1. Extend the fixture.
2. Write the tests.
3. Write `lineage.ts`, `preview.ts`, `build-preview.ts`.
4. Run the Done when commands.
5. List in the pull request each mutation and the test it turned red: use the largest wave; resolve a bare table name in the wrong database; leave a shared file out of the hash.

## Done when

- [ ] `bun run check` exits 0
- [ ] `bun test test/lineage.test.ts test/build-preview.test.ts` exits 0 and its summary has no `fail`
- [ ] `taskrock check fixtures/preview --json | jq -e '.ok and .complete'` exits 0

## Out of scope

- The rules and the CLI (the next tasks).
- Reading the files from disk in the server (the task after).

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
