+++
key = "E-PREVIEW"
title = "Plan preview: schema and API explorers"
type = "Epic"
parent = "INIT"
milestone = "v0.8.0"
+++
## Outcome

- `taskrock-review check <draft> --json` parses the schema files of a draft (Postgres and ClickHouse DDL, proto, GraphQL SDL) and its lineage files, and runs nine cross-reference checks.
- The app shows the system view, the ER diagram of each database, the gRPC and GraphQL explorers, and data lineage, all linked to the tasks that build each artefact, inside the same snapshot as the marks.
- The app carries the taskrock cairn mark, a footer with the hash of the draft, and a static export.
- The skill `taskrock-plan` describes schema files and lineage.

## Decisions already made

- Owner decision of 2026-12-08 (round 1): the explorers stay in the plan but come after the review loop and the computed timeline, and are revisited at the first release of the review app. Product review: they serve none of the six owner jobs, so nothing in the loop waits for them.
- Source of truth: the preview design approved by the owner on 2026-12-08. This epic repeats each decision it needs; a task does not point at that file.
- Schemas are real files in the folder `_shared` of the draft, in the layout of their target repository, and are never extracted from Markdown. Task files carry `size` and `builds` (core). The core checks only that a `builds` path exists.
- All parsing, lineage and rendering of schemas live in `packages/taskrock-review`: Postgres with `libpg-query`, ClickHouse with `clickhouse format --query` when the binary exists, proto with `buf`, GraphQL with `graphql-js`. `buf` is pinned with mise; a missing tool gives a visible "not validated" warning and never a silent pass.
- The artefact id grammar, one for URLs, `builds` and lineage: `pg:<db>.<table>`, `ch:<db>.<table>`, `rpc:<package>.<Service>/<Method>`, `msg:<package>.<Message>`, `gql:<Type>.<field>`, `gqlt:<Type>`, `src:<source id>`, `svc:<service>`, `ui:<route>`.
- The task and artefact links end at `apply`: GitHub is the only store and `builds` is not sent. The embed sends the schema text itself.
- The brand is a cairn of three stones in ink only (`#1f2933` light, `#e4e7eb` dark, `currentColor`): colour always means data. Layout is computed with `elkjs` and drawn as hand-made SVG; no graph framework.
- The adapters (`proto`, `graphql`) are parallel; the four views are parallel; they share `package.json` and the router, and the later pull request rebases.
- Train B, after the review loop and the computed timeline (owner decision of 2026-12-08).

## Not yet specified

None.

## Out of scope

- A catalog-wide force-directed graph, a whole-schema GraphQL graph, a query runner and applying DDL to a database.
- Parsers in the Rust core.

## Done when

- [ ] `gh api repos/tailrocks/taskrock/issues/<number of this issue>/sub_issues --paginate --jq '[.[].state] | length > 0 and all(. == "closed")'` prints `true` (the epic has sub-issues and every one is closed; the old form printed `0` open for an epic with no sub-issue at all, and now prints `false`)
- [ ] `cd packages/taskrock-review && bun src/cli.ts check fixtures/preview --json | jq -e '.ok and ([.findings[] | select(.severity == "error")] | length) == 0'` exits 0
