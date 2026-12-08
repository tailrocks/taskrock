+++
key = "T-PV6"
title = "The rules that tie tasks, schema and lineage together"
type = "Task"
parent = "E-PREVIEW"
blocked_by = ["T-PV5"]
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

`taskrock-review check` also runs `builds-resolves`, `built-by`, `lineage-resolves`, `lineage-covered` and `lineage-order`. The last one finds a task that builds a consumer without waiting for the task that builds what it consumes.

## Decisions already made

- Package root: `packages/taskrock-review/` of `tailrocks/taskrock`. Every relative path below is relative to it and every command runs in it. `taskrock` means the binary of this checkout: run `cargo build --locked -p taskrock` once at the repository root and put `<repository root>/target/debug` first on `PATH`. The tests find the binary through `test/helpers/taskrock.ts`, and the environment variable `TASKROCK_BIN` overrides its path.
- Each rule is a `Rule` in `src/rules/` registered in `RULES` (files `builds.ts` and `lineage.ts`). Every finding has the `file` of the task, `key` of the task or null, and the `artefact` id when there is one.
- `builds-resolves` (error): each entry of a task's `builds` names a file that was read and, with a `#symbol`, a symbol that exists in it and is unique: `Service.Method`, `Message`, `Type.field`, or a table name of a SQL file. Messages: `builds <entry>: the symbol <s> is not in <path>` and `builds <entry>: the symbol <s> is ambiguous in <path>`.
- `built-by` (error): every table, RPC and GraphQL root field (a field of `Query`, `Mutation` or `Subscription`) is built by at least one task. Message `<artefact> is built by no task: add it to the builds of the task that creates it`.
- `lineage-resolves` (error): each name in the lineage files resolves to an artefact: `reads`, `writes`, `calls`, `via`, `queries`, source and service ids. Message `<file>: <name> is not an artefact`.
- `lineage-covered` (error): every RPC has an entry in a `services/*.toml`; every GraphQL root field has `via` or `gateway-local = true`; every table is read or written by some RPC or job, or the finding `lineage-covered` says `<table> is read or written by nothing`.
- `lineage-order` (error): for each edge `consumer -> producer` of the kinds `reads` (RPC reads a table), `writes`, `resolves` (field resolves through an RPC) and `queries` (a UI route queries a field), and for each task `c` that builds the consumer: at least one task that builds the producer must be `c` itself or be in the closure of `blocked_by` of `c` (follow `blocked_by` keys of the draft; a link is not followed). When none is, the finding is in the file of `c`: `<c> builds <consumer>, which <verb> <producer>, built by <p1>[, <p2>]: add blocked_by = ["<p1>"]`. A consumer or producer with no builder is not checked here (`built-by` reports it).
- Tests, in `test/rules-builds.test.ts` and `test/rules-lineage.test.ts`, each rule with one passing and one failing case on edited copies of `fixtures/preview` (add a second RPC with no lineage entry; a `via` that names an RPC that does not exist; remove the task that builds a table; a symbol typo; a symbol that two services share; remove the `blocked_by` between the task that builds `CreateSession` and the task that builds the table `session`): the message of `lineage-order` names the edge and the key to add; adding the `blocked_by` the message asks for makes the finding go away; a blocker through two hops satisfies it.
- Fixture change: `fixtures/preview` must pass all rules; give its tasks the `blocked_by` they need.

## Steps

1. Write the tests.
2. Write `builds.ts`.
3. Write `lineage.ts`.
4. Register the rules.
5. Run the Done when commands.
6. List in the pull request each mutation and the test it turned red: check only the direct blocker; require all producers; skip `gateway-local`.

## Done when

- [ ] `mise exec -- bun run check` exits 0
- [ ] `mise exec -- bun src/cli.ts check fixtures/preview --json | jq -e '.ok and (.findings | map(select(.severity == "error")) | length) == 0'` exits 0
- [ ] `D=$(mktemp -d) && cp -R fixtures/preview "$D/p" && for f in "$D"/p/*/*.md "$D"/p/*.md; do [ -f "$f" ] && sed -i.bak '/^blocked_by/d' "$f"; done; mise exec -- bun src/cli.ts check "$D/p" --json | jq -e '[.findings[] | select(.rule == "lineage-order")] | length > 0'; S=$?; rm -rf "$D"; exit $S` exits 0
- [ ] `taskrock check fixtures/preview --json | jq -e '.ok and .complete'` exits 0

## Out of scope

- Rendering.
- The server (the next task).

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
