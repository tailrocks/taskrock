+++
key = "T-PV14"
title = "Data lineage and the links between tasks and artefacts"
type = "Task"
parent = "E-PREVIEW"
blocked_by = ["T-PV10", "T-PV11", "T-PV12", "T-PV13"]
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

`#/lineage/<artefact id>` draws the data flow around one artefact in five columns: sources, tables, RPCs, GraphQL fields and UI routes. An edge whose producer is built in a later wave than its consumer is red. A selected release dashes everything that does not exist yet. A task card, an issue page and every artefact page link to each other.

## Decisions already made

- Package root: `packages/taskrock-review/` of `tailrocks/taskrock`. Every relative path below is relative to it and every command runs in it. `taskrock` means the binary of this checkout: run `cargo build --locked -p taskrock` once at the repository root and put `<repository root>/target/debug` first on `PATH`. The tests find the binary through `test/helpers/taskrock.ts`, and the environment variable `TASKROCK_BIN` overrides its path.
- Route: `Route` gets `{ kind: "lineage"; id: string; params: { hops: 1 | 2; asOf: string | null; rel: readonly Relation[] } }`. The id is an artefact id of the grammar `pg:`, `ch:`, `rpc:`, `msg:`, `gql:`, `gqlt:`, `src:`, `svc:`, `ui:` and is parsed with `parseArtefactId`; a bad or unknown id is not-found with the closest match. `rel` is a comma-separated filter of relation kinds.
- `src/app/lineage/model.ts` (pure): `lineage(preview: Preview, id: ArtefactId, hops: 1 | 2, rel: ReadonlySet<Relation>): LineageGraph` returns the nodes, each placed in one of the five columns by kind, and the labelled edges within `hops` of the centre (undirected walk over `reads`, `writes`, `calls`, `resolves`, `queries`, `feeds`, `fk`). `badEdges(preview): readonly Edge[]` returns the edges whose producer has a `firstWave` greater than the consumer's `firstWave`: it is the same condition that the rule `lineage-order` uses, written once in `src/model/order.ts` and used by both.
- The view: columns left to right, each box has a ring in the hue of the wave in which it first exists (and the wave number as text); each edge is labelled with its verb; a bad edge is red with a word `built later` and an icon; with `asOf` set to a wave number (digits), boxes and edges whose `firstWave` is later than that wave are dashed. Controls are links: `1 hop` / `2 hops`, a relation filter, and an `As of` select of the waves of the draft.
- Links: the task card and the issue page get a `Builds` row of chips (an icon for table, RPC or field); each chip opens the artefact page (`#/db/...`, `#/grpc/...`, `#/graphql/...`) and every artefact page has `Lineage` linking to `#/lineage/<id>` and `Built by` linking to the issue pages. The epic page of the map gets a `touches` strip with the databases and APIs its tasks build. The task card shows `Size: M · est. 0.5 d` (`hours` divided by `agent_hours_per_day`; no date).
- A guided tour `Walk me through` (EventCatalog's business-flow pattern): a step counter and `Back` and `Next` that walk the critical path of the `plan` scenario one task per screen at `#/tour/<n>`; `Route` gets `{ kind: "tour"; step: number }`, an out-of-range step is not-found.
- Tests, in `test/lineage-model.test.ts`, `test/lineage-view.test.ts`, `test/links.test.ts`: one hop and two hops on the fixture; the relation filter; `badEdges` finds the edge when the producer's task is moved to a later wave and finds none on the fixture; the red edge in the view equals the `lineage-order`-style condition (same function); `asOf` dashes later artefacts; a chip on the issue page links to the artefact and the artefact page links back; the tour has as many steps as the critical path and the first step is the first task of the path; `parseHash` round trips `hops`, `asOf` and `rel`; a bad id is not-found.
- `scripts/shoot-map.ts` shoots a lineage page (with and without `asOf`), a task card with chips and a tour step at three widths and two schemes.

## Steps

1. Write the tests.
2. Move the order condition to `src/model/order.ts` and use it in the rule.
3. Write `lineage/model.ts` and the view.
4. Add the chips, the `touches` strip and the tour.
5. Add the shots.
6. Run the Done when commands.
7. List in the pull request each mutation and the test it turned red: compare waves with `>=`; skip `asOf`; draw a bad edge in the normal colour.

## Done when

- [ ] `mise exec -- bun run check` exits 0
- [ ] `bun test test/lineage-model.test.ts test/lineage-view.test.ts test/links.test.ts` exits 0 and its summary has no `fail`
- [ ] `( mise exec -- bun src/cli.ts fixtures/preview --port 4205 & P=$!; for i in $(seq 100); do curl -sf http://127.0.0.1:4205/api/snapshot | jq -e '.preview.kind == "ready"' > /dev/null && break; sleep 0.3; done; bun scripts/shoot-map.ts http://127.0.0.1:4205/ "$(mktemp -d)"; S=$?; kill $P; exit $S )` exits 0
- [ ] `grep -rn "badEdges\|firstWave" src/rules src/app/lineage | grep -c "order"` prints `2` or more (both use the shared condition)

## Out of scope

- A graph of the whole catalog.
- Sending the links to GitHub: they end at `apply`.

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
