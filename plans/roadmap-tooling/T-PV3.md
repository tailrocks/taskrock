+++
key = "T-PV3"
title = "The GraphQL adapter: compose the schema from the base and its fragments"
type = "Task"
parent = "E-PREVIEW"
blocked_by = ["T-PV1"]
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

`composeGraphql` reads the base schema and every SDL fragment of `_shared/graphql`, validates the composed schema with `graphql-js`, and returns a type artefact for each type and a field artefact for each field, with arguments, return type and description.

## Decisions already made

- Package root: `packages/taskrock-review/` of `tailrocks/taskrock`. Every relative path below is relative to it and every command runs in it. `taskrock` means the binary of this checkout: run `cargo build --locked -p taskrock` once at the repository root and put `<repository root>/target/debug` first on `PATH`. The tests find the binary through `test/helpers/taskrock.ts`, and the environment variable `TASKROCK_BIN` overrides its path.
- Dependency: `bun add graphql`.
- `src/adapters/graphql.ts`: `export function composeGraphql(files: readonly { path: SharedPath; sdl: string }[]): { types: GqlTypeArtefact[]; fields: GqlFieldArtefact[]; findings: Finding[] }`.
  - The file `graphql/base.graphql` is required: it declares `schema`/`Query`/`Mutation`/`Subscription` roots, scalars and `interface Node`. A draft with fragments and no base gets the finding `sdl-valid` (error) `graphql/base.graphql is missing`.
  - Each file is parsed with `parse` from `graphql`. A syntax error is `sdl-valid` (error) with the file and the line, and that file is left out of the composition.
  - The composed schema is `buildASTSchema` of a document that joins the definitions of the base and the fragments: `extend type X` and `extend interface X` are applied with `extendSchema`. An `extend` of a type with no base type, a duplicate field, and every error of `validateSchema` is a `sdl-valid` (error) with the file that defines the field when it is known.
  - Artefact ids: `gqlt:<Type>` for each named type that is not built in, and `gql:<Type>.<field>` for each field of an object, interface or input type. A field holds `args` (`{ name, type, default: string | null }`), `returns` (the printed type) and `doc` (the description). The roots keep `parent` `Query`, `Mutation` or `Subscription`.
- Fixture: `fixtures/preview/_shared/graphql/base.graphql` (the three roots, `interface Node { id: ID! }`, scalars `DateTime` and `UUID`) and `graphql/identity.graphql` with `extend type Query { viewer: Viewer }`, `extend type Mutation { createSession(input: CreateSessionInput!): Session! }`, the types `Viewer implements Node`, `Session` and the input, each with descriptions.
- The second Task of `fixtures/preview` gets `builds = ["graphql/identity.graphql#Mutation.createSession"]`.
- Tests, in `test/graphql.test.ts`: the fixture gives the types and the fields, including `gql:Query.viewer` and `gql:Mutation.createSession` with the right `returns` and `args`; a fragment that extends `Nope` gives `sdl-valid` naming `graphql/identity.graphql`; a missing base; a syntax error names the file and line and the other file still composes; a duplicate field; descriptions end up in `doc`; an enum and an input type are types.

## Steps

1. Write the fixture and the tests.
2. Write `composeGraphql`.
3. Run the Done when commands.
4. List in the pull request each mutation and the test it turned red: skip `validateSchema`; compose without the base; drop `extend`.

## Done when

- [ ] `bun run check` exits 0
- [ ] `bun test test/graphql.test.ts` exits 0 and its summary has no `fail`
- [ ] `bun -e 'import {composeGraphql} from "./src/adapters/graphql.ts"; const f = async (p: string) => ({path: p as never, sdl: await Bun.file("fixtures/preview/_shared/" + p).text()}); const r = composeGraphql([await f("graphql/base.graphql"), await f("graphql/identity.graphql")]); console.log(r.fields.map(x => x.id).filter(i => i.startsWith("gql:Query.") || i.startsWith("gql:Mutation.")).join(","))'` prints `gql:Query.viewer,gql:Mutation.createSession`
- [ ] `taskrock check fixtures/preview --json | jq -e '.ok and .complete'` exits 0

## Out of scope

- Resolving a field to an RPC (lineage, the next task).
- Rendering.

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
