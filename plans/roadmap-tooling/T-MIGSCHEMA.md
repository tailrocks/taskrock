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

A ChainArgos draft that no `apply` has touched keeps its schemas as real files in `_shared/`, with lineage files, `builds` on every task that creates a table, an RPC or a GraphQL field, and `taskrock-review check` accepts it. This is tooling for plans that are written after the first apply (the later waves, planned just in time, and any later roadmap): it never rewrites the body or the front matter of an issue that exists on GitHub, because `apply` creates issues once and never updates them, so a rewrite would make the draft, the approvals and the receipt disagree with GitHub.

## Decisions already made

- Input: a converted ChainArgos draft in which no issue has been created. The script `_tools/migschema.ts` (in the planning branch, next to `convert.ts`) reads `<draft>/.review/applied.json` (schema 1, `docs/apply-result.md`) and, when it lists any key of the draft in `keyToIssue`, prints `refused: <key> was created on GitHub; schema files are for plans that no apply has touched` and exits 3; it writes no file. A draft with no `applied.json` is clean.
- Confirm the Schemalane file naming first (the plans assume `V100__<name>.sql`; say which names Schemalane really takes) and use them.
- Move the 73 inline schema blocks of the plans (43 `sql`, 13 `graphql`, 17 `proto`) into files of `_shared/`, in the layout of the target repositories (`sql/<database>/V<nnn>__<name>.sql`, ClickHouse DDL with the suffix `.ch.sql`, `proto/buf.yaml` and the `.proto` files, `graphql/base.graphql` and fragments).
- Turn the 17 proto blocks into whole files that compile with `buf` against the released `platform-proto` tag: add the imports (`google/protobuf/timestamp.proto`, `buf/validate/validate.proto`, `chainargos/common/v1/*`), put each type in one place, and give the two bare `rpc` blocks a `service`. Write out the 5 SQL templates once for each instance. A template is not a migration.
- Write `_shared/services/*.toml` and `_shared/sources.toml` (the lineage), and `builds` on each task that creates an artefact; replace each inline block of a task body by a `taskrock-embed` block that names the file.
- Output: `taskrock-review check <draft> --json | jq -e '.ok'` exits 0 and has no finding of rule `lineage-order`, `built-by` or `fk-resolves`.

## Steps

1. Write `_tools/migschema.ts` with its guard and the test `migschema_refuses_an_applied_draft` (a draft whose `applied.json` lists one key: exit 3 and no changed file; the same draft with an empty `keyToIssue`: exit 0).
2. Move the blocks by kind and compile each kind (`buf build`, the Postgres parser, the GraphQL composition).
3. Write the lineage files and the `builds` lists.
4. Run `taskrock-review check` until it is clean.
5. Run the Done when commands.

## Done when

- [ ] `bun test <ChainArgos draft folder>/_tools/migschema.test.ts` exits 0 and its summary has no `fail` (it includes `migschema_refuses_an_applied_draft`)
- [ ] `bun <ChainArgos draft folder>/_tools/migschema.ts <a copy of the draft whose .review/applied.json lists one created key>` exits 3 and `git -C <that copy> status --porcelain` prints nothing
- [ ] `taskrock-review check <ChainArgos draft folder> --json | jq -e '.ok'` exits 0
- [ ] `mise exec -- buf build <ChainArgos draft folder>/_shared/proto` exits 0
- [ ] `taskrock check <ChainArgos draft folder> --json | jq -e '.ok and .complete'` exits 0

## Out of scope

- Creating issues.
- Changing what a task builds: only where the files live.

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
