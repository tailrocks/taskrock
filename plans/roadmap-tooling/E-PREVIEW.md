+++
key = "E-PREVIEW"
title = "Plan preview: timelines, schema and API explorers"
type = "Epic"
parent = "INIT"
milestone = "v0.7.0"
+++
## Outcome

- `taskrock-review check <draft> --json` parses the schema files of a draft (Postgres and ClickHouse DDL, proto, GraphQL SDL) and its lineage files, and runs nine cross-reference checks.
- The app shows a computed timeline toward 2026-12-31 with a verdict for each release, from the stored sizes, lanes and waits.
- The app shows the system view, the ER diagram of each database, the gRPC and GraphQL explorers, and data lineage, all linked to the tasks that build each artefact.
- The app carries the taskrock cairn mark, a footer with the hash of the draft, and a static export.

## Decisions already made

- Source of truth: the design `preview-design.md` of the roadmap session, approved by the owner on 2026-12-08 with every recommended answer of its section G. This epic repeats each decision it needs; a task does not point at that file.
- Schemas are real files in the folder `_shared` of the draft, in the layout of their target repository, and are never extracted from Markdown (extraction compiled 0 of 17 proto blocks). Task files carry `size` and `builds` (core, version 0.6.0 and 0.7.0). The core checks only that a `builds` path exists.
- All parsing, lineage, scheduling and rendering live in `taskrock-review`: Postgres with `libpg-query`, ClickHouse with `clickhouse format --query` when the binary exists, proto with `buf`, GraphQL with `graphql-js`. `buf` is pinned with mise; a missing tool gives a visible "not validated" warning and never a silent pass.
- The artefact id grammar, one for URLs, `builds` and lineage: `pg:<db>.<table>`, `ch:<db>.<table>`, `rpc:<package>.<Service>/<Method>`, `msg:<package>.<Message>`, `gql:<Type>.<field>`, `gqlt:<Type>`, `src:<source id>`, `svc:<service>`, `ui:<route>`.
- The Gantt rule of `VISUAL-DESIGN.md` is refined, not reversed: a bar may appear only when it is computed from stored `size` values and lane settings, it is labelled "estimate", it shows a range, and no date is typed in by hand. The year-end verdict of the design: W0 by 12-10 and W1a by about 12-18 fit; W1b and the W1c code are a stretch for 12-31; all tasks by 12-31 do not fit.
- The task and artefact links end at `apply`: GitHub is the only store and `builds` is not sent. The embed sends the schema text itself.
- The brand is a cairn of three stones in ink only (`#1f2933` light, `#e4e7eb` dark, `currentColor`): colour always means data. Layout is computed with `elkjs` and drawn as hand-made SVG; no graph framework.
- Tasks run one after another in `tailrocks/taskrock-review` because each adds dependencies and edits `src/app/main.ts` and `package.json`.

## Not yet specified

None for the tasks listed. The ChainArgos data is migrated by a separate plan (owner task of the initiative).

## Out of scope

- A catalog-wide force-directed graph, a whole-schema GraphQL graph, a query runner, Monte Carlo schedules and applying DDL to a database.
- Parsers in the Rust core.

## Done when

- [ ] `gh api repos/tailrocks/taskrock/issues/<number of this issue>/sub_issues --paginate --jq '[.[] | select(.state == "open")] | length'` prints `0`
- [ ] `D=$(mktemp -d) && git clone --quiet https://github.com/tailrocks/taskrock-review "$D/r" && (cd "$D/r" && bun install --frozen-lockfile && bun src/cli.ts check fixtures/preview --json | jq -e '.ok and ([.findings[] | select(.severity == "error")] | length) == 0'); S=$?; rm -rf "$D"; exit $S` exits 0
