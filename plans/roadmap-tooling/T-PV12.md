+++
key = "T-PV12"
title = "The gRPC explorer with a column navigator"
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

`#/grpc/<package>/<Service>/<Method>` opens the proto packages, services, methods and messages in columns, in the style of the buf registry. A method shows its documentation, its request and response, the tables it reads and writes, the sources it calls, the GraphQL fields that use it and the tasks that build it. Everything works by keyboard alone.

## Decisions already made

- Package root: `packages/taskrock-review/` of `tailrocks/taskrock`. Every relative path below is relative to it and every command runs in it. `taskrock` means the binary of this checkout: run `cargo build --locked -p taskrock` once at the repository root and put `<repository root>/target/debug` first on `PATH`. The tests find the binary through `test/helpers/taskrock.ts`, and the environment variable `TASKROCK_BIN` overrides its path.
- The column navigator is a reusable component `src/app/explorer/columns.ts`: `export function columns(items: readonly Column[], selected: readonly string[], href: (path: readonly string[]) => string): View`, where each `Column` is a list of entries (`label`, `hint`, `href`) and the selected path decides how many columns show. The breadcrumb is the path. The GraphQL explorer of the next task uses it too.
- Routes: `Route` gets `{ kind: "grpc"; path: readonly string[]; params: { message: string | null } }`, with `path` = `[]`, `[package]`, `[package, Service]` or `[package, Service, Method]`, and `message` the id of an open message type. Parsed with zod. An unknown package, service, method or message renders not-found with the closest match. The URL round-trips.
- Columns: packages, the services of a package (a method that the lineage marks `internal` shows `(internal)`; an RPC is internal when its service file lists it in `internal = [...]`; add that optional key to the `services/*.toml` schema), the methods of a service, then the detail pane of a method.
- The detail pane shows, in order: the doc comment; `request` and `response` as chips that open the message as one more column; `streaming` when it is not `unary`; the error reasons: for an enum named `ErrorReason` in the package, each value with the methods whose lineage lists it (`errors = ["NO_TENANT"]` in the RPC table; add that optional key to the schema); `reads` and `writes` chips (links to `#/db/<db>/<table>`), `calls` chips, `used by` (the GraphQL fields whose `via` has this RPC, linking to `#/graphql/...`), and `built by` with the task keys and their waves (links to the issue pages).
- A message opens as a field table: number, name, type (a message type is a link that opens one more column), `optional` or `repeated`, and the `buf.validate` rules printed as text from the raw JSON. An enum lists its values with their numbers.
- Keyboard: the arrow keys move between entries and columns, `Enter` opens, `Backspace` goes up one column, the focus ring is visible, and every column is a list with the right ARIA roles (`tree` or `listbox`). A pointer user sees the same.
- Tests, in `test/columns.test.ts` and `test/grpc-view.test.ts`: a path of three opens three columns plus the detail; the href of each entry is the path with one more segment; the detail of `CreateSession` shows its `reads`, `writes`, `calls`, `used by` and `built by` chips for the fixture; an unknown method gives not-found with `CreateSesion` suggesting `CreateSession`; a message with a message-typed field shows a link; the `ErrorReason` values link to their methods; `parseHash` round trips the path and `message`; keyboard behaviour with `happy-dom` (`ArrowDown`, `ArrowRight`, `Enter`, `Backspace`) moves the selection and changes the hash.
- `scripts/shoot-map.ts` shoots `#/grpc`, a service and a method at three widths and two schemes.

## Steps

1. Write the tests.
2. Extend the lineage schema with `internal` and `errors`.
3. Write `columns.ts`.
4. Write the gRPC pages and the route.
5. Add the shots.
6. Run the Done when commands.
7. List in the pull request each mutation and the test it turned red: open all columns at once; lose `message` in the URL; skip the keyboard.

## Done when

- [ ] `mise exec -- bun run check` exits 0
- [ ] `bun test test/columns.test.ts test/grpc-view.test.ts` exits 0 and its summary has no `fail`
- [ ] `( mise exec -- bun src/cli.ts fixtures/preview --port 4203 & P=$!; for i in $(seq 100); do curl -sf http://127.0.0.1:4203/api/snapshot | jq -e '.preview.kind == "ready"' > /dev/null && break; sleep 0.3; done; bun scripts/shoot-map.ts http://127.0.0.1:4203/ "$(mktemp -d)"; S=$?; kill $P; exit $S )` exits 0

## Out of scope

- The GraphQL explorer (the next task) and lineage.
- Calling an RPC: there is no live API.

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
