+++
key = "O-MIGRATE"
title = "Plan the ChainArgos migration of inline schema blocks"
type = "Task"
parent = "E-PREVIEW"
blocked_by = ["T-PV6"]
milestone = "v0.7.0"
agent = "Owner"
+++
## Outcome

The ChainArgos roadmap draft keeps its schemas as real files in `_shared/`, with lineage files and a `size` on every task, and `taskrock-review check` accepts it.

## Question

Please start the ChainArgos migration as its own `taskrock-plan` session on a ChainArgos planning branch. It is the owner's plan, not a task of this one. The work, for the planner:

1. Confirm the Schemalane file naming first. The plans assume `V100__<name>.sql`; say which names Schemalane really takes.
2. Move the 73 inline schema blocks of the plans (43 `sql`, 13 `graphql`, 17 `proto`) into files of `_shared/`, in the layout of the target repositories.
3. Turn the 17 proto blocks into whole files that compile with `buf` against the released `platform-proto` tag: add the imports (`google/protobuf/timestamp.proto`, `buf/validate/validate.proto`, `chainargos/common/v1/*`), put each type in one place, and give the two bare `rpc` blocks (01-1177 and 01-1255) a `service`.
4. Write out the 5 SQL templates once for each instance: 00-471, 00-547, 00-707, 10-183 and 10-455. A template is not a migration.
5. Name the ClickHouse DDL (plans 03 and 09, and the examples 03-252 and 09-90 only if they are real DDL) with the suffix `.ch.sql`.
6. Write `services/*.toml`, `sources.toml` and `estimate.toml` (lanes: `platform` 3, `platform-gateway` 2, `infrastructure` 2, `platform-proto` 1 fixed; waits such as the 21 days of the Reth trace backfill; `no_work` days of the owner).
7. Give each of the 849 tasks a `size`, and add `builds` to every task that creates a table, an RPC or a GraphQL field.

## Why it matters

The timeline, the system views and the lineage checks of the review app can only tell the owner whether the plan fits 2026-12-31 when sizes, schema files and lineage exist. Until then the verdict says `unavailable`. The preview design says that all 849 tasks by 2026-12-31 is not reasonable; W0 by 12-10 and W1a by about 12-18 fit, and W1b and the W1c code are a stretch.

## Recommended answer

Start it after `taskrock-review check` (the rules of the preview epic) is merged, as a session of `taskrock-plan` with one subagent for each plan. Keep the draft on a planning branch until it is applied.

## Done when

- [ ] `bunx github:tailrocks/taskrock-review check <ChainArgos draft folder> --json | jq -e '.ok'` exits 0
- [ ] `mise exec -- buf build <ChainArgos draft folder>/_shared/proto` exits 0
- [ ] `taskrock check <ChainArgos draft folder> --json | jq -e '[.issues[] | select((.type == "Task" or .type == "Bug") and .size == null and .routing.agent != "Owner")] | length == 0'` exits 0
