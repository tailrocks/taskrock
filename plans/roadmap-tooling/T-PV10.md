+++
key = "T-PV10"
title = "The ER diagram of a database"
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

`#/db/<db>` shows the tables of one database as cards with column-to-column foreign key edges, index chips and row-level security badges. `#/db/<db>/<table>` shows one table with its neighbours at one or two hops. A button copies the view as a Mermaid `erDiagram`.

## Decisions already made

- Package root: `packages/taskrock-review/` of `tailrocks/taskrock`. Every relative path below is relative to it and every command runs in it. `taskrock` means the binary of this checkout: run `cargo build --locked -p taskrock` once at the repository root and put `<repository root>/target/debug` first on `PATH`. The tests find the binary through `test/helpers/taskrock.ts`, and the environment variable `TASKROCK_BIN` overrides its path.
- Dependency: `bun add elkjs`. The layout is computed once with ELK's layered algorithm and ports for columns; the drawing is hand-made SVG. No graph framework.
- Routes: `Route` gets `{ kind: "db"; db: string; table: string | null; params: { hops: 1 | 2; tab: "diagram" | "anomalies" } }`. Defaults `hops=1`, `tab=diagram`. Parsed with zod. An unknown database or table renders not-found with the names of the closest matches.
- `src/app/db/layout.ts`: `export async function layoutTables(tables: readonly TableArtefact[]): Promise<Layout>` returns for each table a box (x, y, w, h), for each column a port on the right and on the left side of its row, and for each foreign key a polyline from the port of its column to the port of the referenced column. A test must be able to read the port positions.
- Card content, in order: the table name and the engine; one row for each column with a key icon for primary key columns, the name, the type, `NN` for not null and a marker for a foreign key; the index chips (`idx <name> (<cols>)` with the partial `WHERE` text); an RLS badge with the policy count (a click opens the policy text with `USING`, `WITH CHECK` and roles); the role list of the grants; and the footer `built by <task keys> (wave <n>) · read by <rpcs>`, from the `builds` edges and the `reads` edges of the preview, each linking to the issue page or the artefact page. Enums are small cards. Triggers are listed in the table panel and not drawn. A ClickHouse table shows `ENGINE`, `ORDER BY` and `PARTITION BY` in place of the RLS badge.
- A database with more than 20 tables opens grouped by migration file; a group expands on click. At most about 12 cards are open at first, then `Show <n> more`.
- The anomalies tab lists the findings of the rules `fk-resolves`, `fk-indexed` and `rls-policy` for this database, each with its file.
- Mermaid export: `toMermaid(tables: readonly TableArtefact[]): string` returns an `erDiagram` with the entities, their columns (`type name PK|FK`) and the relations with `||--o{`; the button copies it to the clipboard and shows `Copied`. The export is an export only: indexes and policies are not in it.
- Tests, in `test/db-layout.test.ts`, `test/mermaid.test.ts`, `test/db-view.test.ts`: the end of each foreign key polyline is the port of the referenced column (compare the coordinates); two tables never overlap; `toMermaid` of the fixture equals a golden text in `test/golden/identity.mmd`; the card of `session` holds the index chip with its `WHERE`, the RLS badge with `2` or the fixture's policy count, and `built by` with the task key; a database of 25 tables is grouped by file; `parseHash` round-trips `hops` and `tab`; an unknown table gives not-found with a suggestion.
- `scripts/shoot-map.ts` shoots `#/db/identity` and `#/db/identity/session?hops=2` at three widths and two schemes; no overflow.

## Steps

1. Write the tests.
2. Add `elkjs` and write `layout.ts`.
3. Write the card and the view.
4. Write `toMermaid` and the button.
5. Add the route and the shots.
6. Run the Done when commands.
7. List in the pull request each mutation and the test it turned red: end an edge at the table box; drop the partial `WHERE`; export indexes to Mermaid.

## Done when

- [ ] `mise exec -- bun run check` exits 0
- [ ] `bun test test/db-layout.test.ts test/mermaid.test.ts test/db-view.test.ts` exits 0 and its summary has no `fail`
- [ ] `( mise exec -- bun src/cli.ts fixtures/preview --port 4201 & P=$!; for i in $(seq 100); do curl -sf http://127.0.0.1:4201/api/snapshot | jq -e '.preview.kind == "ready"' > /dev/null && break; sleep 0.3; done; bun scripts/shoot-map.ts http://127.0.0.1:4201/ "$(mktemp -d)"; S=$?; kill $P; exit $S )` exits 0

## Out of scope

- The system view (the next task) and the explorers.
- Drawing every table of a large database at once.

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
