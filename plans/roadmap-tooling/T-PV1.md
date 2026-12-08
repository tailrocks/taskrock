+++
key = "T-PV1"
title = "The artefact model and the Postgres and ClickHouse adapters"
type = "Task"
parent = "E-PREVIEW"
blocked_by = ["T-RVE2E", "T-RVCUT", "T-BUILDS"]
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

`parsePostgres` turns Postgres DDL into table artefacts with columns, keys, indexes, row-level security and grants, and `readClickhouse` does the same for ClickHouse tables, with a visible warning when it could not validate them. The branded artefact ids exist and parse.

## Decisions already made

- Package root: `packages/taskrock-review/` of `tailrocks/taskrock`. Every relative path below is relative to it and every command runs in it. `taskrock` means the binary of this checkout: run `cargo build --locked -p taskrock` once at the repository root and put `<repository root>/target/debug` first on `PATH`. The tests find the binary through `test/helpers/taskrock.ts`, and the environment variable `TASKROCK_BIN` overrides its path.
- Dependency: `bun add libpg-query`. `bun add -d @types/bun` is already there.
- `src/model/result.ts`: `export type Result<T, E> = { ok: true; value: T } | { ok: false; error: E }` and `ok`, `err` helpers. `src/model/finding.ts`: `export type Finding = { file: string; key: string | null; artefact: string | null; rule: string; severity: "error" | "warning"; message: string }`.
- `src/model/artefact.ts`: the brands `ArtefactId`, `TaskKey`, `Wave`, `SharedPath` (`type Brand<T, B extends string> = T & { readonly __brand: B }`); `parseArtefactId(text: string): Result<ArtefactId, ParseError>` for the grammar `pg:<db>.<table>`, `ch:<db>.<table>`, `rpc:<package>.<Service>/<Method>`, `msg:<package>.<Message>`, `gql:<Type>.<field>`, `gqlt:<Type>`, `src:<id>`, `svc:<service>`, `ui:<route>`, where a name is `[A-Za-z0-9_.-]+` and the rest of `ui:` is a route that starts with `/`; one constructor for each kind (`pgTable(db, table)` and so on). The `Artefact` union has these members, exactly: `table` (`id`, `engine: "postgres" | "clickhouse"`, `db`, `name`, `columns: Column[]` with `name`, `type`, `notNull`, `default: string | null`, `primaryKey: string[]`, `indexes: Index[]` with `name`, `columns`, `unique`, `where: string | null`, `foreignKeys: ForeignKey[]` with `columns`, `refTable`, `refColumns`, `rls: { enabled: boolean; policies: Policy[] } | null` with `Policy = { name, command, roles, using: string | null, withCheck: string | null }`, `grants: { role: string; privileges: string[] }[]`, `doc: string`, `clickhouse: { engine: string; orderBy: string[]; partitionBy: string | null } | null`, `file: SharedPath`, `migration: string`), and the other kinds with the fields below, which later tasks fill: `rpc` (`pkg`, `service`, `method`, `request`, `response`, `streaming`, `doc`, `file`), `message` (`fields`, `doc`, `file`), `gqlField` (`parent`, `field`, `args`, `returns`, `doc`, `file`), `gqlType` (`fields`, `file`), `source` (`sourceKind`), `service` (`repo`, `databases`, `packages`) and `ui` (`route`). Every member has `kind` and `id`.
- `src/adapters/postgres.ts`: `export async function parsePostgres(db: string, files: readonly { path: SharedPath; sql: string }[]): Promise<{ tables: TableArtefact[]; enums: EnumDef[]; findings: Finding[] }>`. Files are applied in the order of their file names (`V001__a.sql` before `V002__b.sql`), so an `ALTER TABLE` or `CREATE INDEX` of a later file changes a table of an earlier one. It reads the parse tree of `libpg-query` (`parse`): `CreateStmt` (columns, `NOT NULL`, defaults, primary key and foreign key constraints), `IndexStmt` (with the partial `WHERE` text cut from the source by the node's location), `AlterTableStmt` (`AT_AddConstraint` for a foreign key, `AT_EnableRowSecurity`), `CreatePolicyStmt`, `GrantStmt`, `CommentStmt` (on a table or a column: `doc`), `CreateEnumStmt`, and `CreateTrigStmt` (kept as a name list on the table). A statement it does not read is ignored. A file that does not parse gives one finding `sql-parses` (error, the message of the parser with its line) and no tables from that file. Table names are the unqualified name; the `db` is the argument.
- `src/adapters/clickhouse.ts`: `export async function readClickhouse(db: string, files: readonly { path: SharedPath; sql: string }[], run: Runner): Promise<{ tables: TableArtefact[]; findings: Finding[] }>`. A file whose name ends with `.ch.sql` is ClickHouse. When `Bun.which("clickhouse")` is set, it runs `clickhouse format --query <sql>` and a failure is the finding `sql-parses` (error). When the binary is missing, each file gets one finding `ch-not-validated` (warning) `ClickHouse DDL not validated: install clickhouse with mise`. The typed reader accepts `CREATE TABLE [db.]name (columns) ENGINE = <engine>(...) [PARTITION BY <expr>] [ORDER BY <expr or (list)>]` and gives engine, order by and partition by; a statement outside this shape gives the finding `ch-unsupported` (warning) and no table.
- `Runner` is the type of `src/server/snapshot.ts` (the review app's `SnapshotSource`), moved to `src/model/runner.ts` and imported from there by both.
- Fixture: `fixtures/preview/` is a draft that passes `taskrock check`: `plan.toml`, an Initiative, an Epic and two Tasks with `size` and `builds`, and `_shared/sql/identity/V001__tenant.sql` (table `tenant`: `id uuid primary key`, `name text not null`, `version bigint not null`, RLS enabled and one policy), `_shared/sql/identity/V002__session.sql` (table `session`: `tenant_id uuid not null references tenant(id)`, `id uuid`, `refresh_expires_date timestamptz not null`, primary key `(tenant_id, id)`, a partial index `session_live` on `(tenant_id) where refresh_expires_date > now()`, a policy, a `COMMENT ON TABLE`, a grant) and `_shared/sql/analytics/V010__ethereum_transfer.ch.sql` (a `MergeTree` table ordered by `(block_number)`). `test/fixtures.test.ts` requires that `taskrock check fixtures/preview --json` is `ok` and `complete`.
- Tests, in `test/model-artefact.test.ts`, `test/postgres.test.ts`, `test/clickhouse.test.ts`: every id kind round-trips and `parseArtefactId("pg:x")` and `"rpc:a.B"` are errors; the fixture gives `tenant` with its policy and RLS and `session` with the composite key, the foreign key, the partial index with its `where` text, the comment and the grant; a later migration's `ALTER TABLE ... ADD CONSTRAINT` reaches an earlier table; a syntax error gives `sql-parses` with a line and no table; ClickHouse without the binary gives `ch-not-validated` and still gives the table (use a `Runner` that is never called); with a fake runner that fails, `sql-parses`; the order by and engine are read.

## Steps

1. Create the fixture and the tests.
2. Write `result.ts`, `finding.ts`, `artefact.ts`, `runner.ts`.
3. Write `postgres.ts`.
4. Write `clickhouse.ts`.
5. Run the Done when commands.
6. List in the pull request each mutation and the test it turned red: apply files in reverse order; ignore the `where` of an index; pass a ClickHouse file with no warning.

## Done when

- [ ] `bun run check` exits 0
- [ ] `taskrock check fixtures/preview --json | jq -e '.ok and .complete'` exits 0
- [ ] `bun test test/postgres.test.ts test/clickhouse.test.ts test/model-artefact.test.ts` exits 0 and its summary has no `fail`
- [ ] `bun -e 'import {parsePostgres} from "./src/adapters/postgres.ts"; const sql = await Bun.file("fixtures/preview/_shared/sql/identity/V002__session.sql").text(); const r = await parsePostgres("identity", [{path: "sql/identity/V002__session.sql" as never, sql}]); console.log(r.tables.map(t => t.name).join(","))'` prints `session`

## Out of scope

- Proto, GraphQL, lineage and any rule.
- Applying the DDL to a database.

## Capabilities

Declared in the plan and approved with this draft's digest. A builder session gets the service-account token of each vault under `credentials` and no other, and writes outside a pull request only through the protected workflow named in `external_writes`; the launcher reads this block from the approved commit, never from the issue text.

```toml
credentials = []
external_writes = []
grants = []
denies = []
owner_login = false
admin_scope = false
risk = ["data-migration"]
```
