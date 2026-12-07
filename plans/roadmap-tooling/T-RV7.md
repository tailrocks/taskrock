+++
key = "T-RV7"
title = "The map inside a wave and inside an epic (levels 1 and 2)"
type = "Task"
repo = "tailrocks/taskrock-review"
parent = "E-REVIEW"
blocked_by = ["T-RV6"]
milestone = "v0.7.0"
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

`#/map/<stop id>` shows one wave as lanes of epics, and `#/map/<stop id>/<epic key>` shows one epic as numbered steps. A task opens as a card with a link to its issue page. A toggle `Your tasks` keeps only the owner's tasks at every level.

## Decisions already made

- Routes: `Route`'s `map` variant becomes `{ kind: "map"; at: { level: 0 } | { level: 1; stop: string } | { level: 2; stop: string; epic: string }; params: MapParams }`. `MapParams` gains `t` (the key of the task whose card is open) and `focus` (a key). Both are parsed with zod; an unknown stop, epic or task key renders the not-found page that names it. The breadcrumb shows level, stop and epic and links back.
- `src/app/map/data.ts` gains `lanes(stop: Stop): readonly Lane[]` with `Lane = { initiative: Issue | null; epics: readonly EpicBox[] }` and `EpicBox = { epic: Issue; tasks: readonly Issue[] }`. A lane is the root Initiative of the epics; epics with no Initiative ancestor form the lane `null`, titled `Other`. `steps(stop, epic): readonly (readonly Issue[])[]` returns the tasks of the epic grouped by dependency depth inside the stop (depth 1 has no blocker in the stop).
- `src/app/map/level1.ts`: lanes run down; each epic is a box with its title and one square for each task (an owner task has the owner hue and an icon); the longest chain of the stop is always drawn and numbered; every other link appears only in focus mode (select or focus a box: its links are drawn, the rest dims). At most 12 boxes show first, then the button `Show <n> more`.
- `src/app/map/level2.ts`: the tasks as a vertical list of numbered steps; focus mode marks what a task needs and what it unlocks.
- `src/app/map/card.ts`: the task card as a drawer: title, one line from the first sentence of `Outcome`, the waits-for and unblocks lists, repository, `You` for an owner task, and the link `Full details` to `#/issue/<key>`. `Escape` closes it and returns the focus to the square.
- The toolbar toggle `Your tasks` sets `mine=1`; with it only owner tasks are counted and shown.
- Every control is reachable and usable by keyboard; the focus ring is visible; targets are at least 24 by 24 CSS pixels.
- `scripts/shoot-map.ts` takes more shots: level 1 of each wave of `fixtures/draft-roadmap`, level 2 of one epic, a card open, focus mode, and `mine=1`, each at 400, 700 and 1280 px in light and in dark.
- Tests, in `test/map-lanes.test.ts` and `test/level1.test.ts`: lanes group epics by Initiative and put the rest in `Other`; `steps` depth on a chain of three; the 13th box is behind `Show 1 more`; the route round trip (`parseHash(hrefs.map(at, params))` equals `{ kind: "map", at, params }`) for every level; an unknown epic gives the not-found page; `mine=1` keeps only owner tasks; the card closes on `Escape`.

## Steps

1. Write the tests.
2. Extend the route and the data functions.
3. Write `level1.ts`, `level2.ts` and `card.ts`.
4. Add the toggle and the keyboard behaviour.
5. Extend `scripts/shoot-map.ts`.
6. Run the Done when commands.
7. List in the pull request each mutation and the test it turned red: draw every link by default; drop the `Other` lane; ignore `mine`.

## Done when

- [ ] `bun run check` exits 0
- [ ] `( bun src/cli.ts fixtures/draft-roadmap --port 4196 & P=$!; for i in $(seq 50); do curl -sf http://127.0.0.1:4196/api/draft > /dev/null && break; sleep 0.2; done; bun scripts/shoot-map.ts http://127.0.0.1:4196/ "$(mktemp -d)"; S=$?; kill $P; exit $S )` exits 0 (no console error, no overflow, at three widths and two schemes)
- [ ] `bun test test/map-lanes.test.ts test/level1.test.ts` exits 0 and its summary has no `fail`
- [ ] `wc -l src/app/map/*.ts | awk '$2 != "total" && $1 > 400' | wc -l` prints `0`

## Out of scope

- The guided tour and the preview views.
- Drawing dates: no bar in the map has a date.
