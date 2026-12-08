+++
key = "T-PV13"
title = "The GraphQL explorer"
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

`#/graphql/<Type>/<field>` opens Query, Mutation and Subscription, then a field with its arguments, return type and description, then a type with its fields. A field shows which RPCs it resolves through and which UI routes query it. A type can show its neighbours at one hop on demand.

## Decisions already made

- Package root: `packages/taskrock-review/` of `tailrocks/taskrock`. Every relative path below is relative to it and every command runs in it. `taskrock` means the binary of this checkout: run `cargo build --locked -p taskrock` once at the repository root and put `<repository root>/target/debug` first on `PATH`. The tests find the binary through `test/helpers/taskrock.ts`, and the environment variable `TASKROCK_BIN` overrides its path.
- It uses `columns()` of `src/app/explorer/columns.ts` from the gRPC explorer.
- Routes: `Route` gets `{ kind: "graphql"; path: readonly string[]; params: { neighbours: "1" | null } }`, with `path` = `[]`, `[Root]` (`Query`, `Mutation` or `Subscription`), `[Type, field]` or `[Type]` (`gqlt:` page). Parsed with zod; unknown names are not-found with the closest match; the URL round-trips.
- Columns: the three roots, the fields of a root, then the detail of a field or the fields of a type. A field's detail shows: the description; the arguments (name, type, default, each type a link); the return type (a link); `resolves via` chips (links to the gRPC explorer from `via`); `gateway-local` as a word when the lineage says so; `queried by` chips from the UI routes (`ui:` ids); `built by` task chips. A type page shows its fields and the interfaces it implements, with `implements Node` as a chip.
- The neighbourhood: `?neighbours=1` on a type page shows a small SVG with the type and its direct field types and implementers (one hop only), laid out with `layoutGraph` of `src/app/layout/elk.ts`. A whole-schema graph is not drawn. The page has 633 types in the ChainArgos plans, so the neighbour view limits itself to 12 nodes and a button `Show <n> more`.
- Tests, in `test/graphql-view.test.ts`: the root column lists the roots that exist; `Mutation.createSession` shows its argument type as a link, `resolves via` the RPC and `built by` the task; `Query.viewer` shows `gateway-local`; a type with an interface shows the chip; `?neighbours=1` shows at most 12 nodes; an unknown field gives not-found with a suggestion; `parseHash` round trips; the keyboard test of the previous task passes on this explorer.
- `scripts/shoot-map.ts` shoots `#/graphql`, a root, a field and a type at three widths and two schemes.

## Steps

1. Write the tests.
2. Write the GraphQL model (`src/app/graphql/model.ts`) and views.
3. Add the route and the neighbours view.
4. Add the shots.
5. Run the Done when commands.
6. List in the pull request each mutation and the test it turned red: draw two hops; drop `gateway-local`; lose the argument link.

## Done when

- [ ] `mise exec -- bun run check` exits 0
- [ ] `bun test test/graphql-view.test.ts` exits 0 and its summary has no `fail`
- [ ] `( mise exec -- bun src/cli.ts fixtures/preview --port 4204 & P=$!; for i in $(seq 100); do curl -sf http://127.0.0.1:4204/api/snapshot | jq -e '.preview.kind == "ready"' > /dev/null && break; sleep 0.3; done; bun scripts/shoot-map.ts http://127.0.0.1:4204/ "$(mktemp -d)"; S=$?; kill $P; exit $S )` exits 0

## Out of scope

- A query runner and a whole-schema graph.
- Lineage (the next task).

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
