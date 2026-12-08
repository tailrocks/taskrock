+++
key = "T-MIGSCHEMA"
title = "Move the ChainArgos schema blocks into `_shared` files"
type = "Task"
parent = "E-MIGRATE"
blocked_by = ["T-MIGRATE", "T-PV6"]
milestone = "v0.8.0"
agent = "tailrocks-architect"
runtime = "claude"
model = "claude-sonnet-5-5"
effort = "high"
review_agent = "tailrocks-code-reviewer"
review_runtime = "codex"
review_model = "gpt-6.2-sol"
review_effort = "high"
+++
## Outcome

The ChainArgos draft keeps its schemas as real files in `_shared/`, with lineage files, `builds` on every task that creates a table, an RPC or a GraphQL field, and `taskrock-review check` accepts it.

## Decisions already made

- Input: the converted draft of the task `Convert the ChainArgos roadmap into one draft`.
- Confirm the Schemalane file naming first (the plans assume `V100__<name>.sql`; say which names Schemalane really takes) and use them.
- Move the 73 inline schema blocks of the plans (43 `sql`, 13 `graphql`, 17 `proto`) into files of `_shared/`, in the layout of the target repositories (`sql/<database>/V<nnn>__<name>.sql`, ClickHouse DDL with the suffix `.ch.sql`, `proto/buf.yaml` and the `.proto` files, `graphql/base.graphql` and fragments).
- Turn the 17 proto blocks into whole files that compile with `buf` against the released `platform-proto` tag: add the imports (`google/protobuf/timestamp.proto`, `buf/validate/validate.proto`, `chainargos/common/v1/*`), put each type in one place, and give the two bare `rpc` blocks a `service`. Write out the 5 SQL templates once for each instance. A template is not a migration.
- Write `_shared/services/*.toml` and `_shared/sources.toml` (the lineage), and `builds` on each task that creates an artefact; replace each inline block of a task body by a `taskrock-embed` block that names the file.
- Output: `taskrock-review check <draft> --json | jq -e '.ok'` exits 0 and has no finding of rule `lineage-order`, `built-by` or `fk-resolves`.

## Steps

1. Move the blocks by kind and compile each kind (`buf build`, the Postgres parser, the GraphQL composition).
2. Write the lineage files and the `builds` lists.
3. Run `taskrock-review check` until it is clean.
4. Run the Done when commands.

## Done when

- [ ] `taskrock-review check <ChainArgos draft folder> --json | jq -e '.ok'` exits 0
- [ ] `mise exec -- buf build <ChainArgos draft folder>/_shared/proto` exits 0
- [ ] `taskrock check <ChainArgos draft folder> --json | jq -e '.ok and .complete'` exits 0

## Out of scope

- Creating issues.
- Changing what a task builds: only where the files live.
