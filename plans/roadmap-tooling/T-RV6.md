+++
key = "T-RV6"
title = "The map data and the big picture (level 0)"
type = "Task"
repo = "tailrocks/taskrock-review"
parent = "E-REVIEW"
blocked_by = ["T-RV5"]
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

`#/map` (and `#/`) shows the journey of the plan: one stop for each wave in order, with a bar for its tasks, its owner tasks, a "Start here" badge and a review progress line. Hovering or focusing a stop draws the links to the waves it needs and unlocks. The data comes only from the draft: no text of a product or wave is written in the code.

## Decisions already made

- Design source: `VISUAL-DESIGN.md` of the repository (sections 3 and 4, level 0). The old `map.ts` is in the first commit and may be read for the drawing code; the data layer is new.
- `src/app/map/data.ts` (pure, no DOM): `export interface Stop { readonly id: string; readonly title: string; readonly description: string | null; readonly wave: number | null; readonly tasks: readonly Issue[]; readonly owners: number; readonly epics: number }`, `export interface MapData { readonly stops: readonly Stop[]; readonly links: ReadonlyMap<string, number>; readonly longestChain: (stop: Stop) => number }` and `export function mapData(model: Model): MapData`.
  - A task is an issue with no children. A stop is a milestone of the plan; it is sorted by wave, a missing wave last, ties in the order of `plan.milestones`. A stop with no task is left out. An issue with no milestone goes to a stop with the id `none` and the title `No milestone`, last.
  - `links` holds `"<blocker stop id>><waiting stop id>"` with the number of task-level `blocked_by` links between two different stops.
  - `owners` counts the tasks with `isOwner`. `epics` counts the issues of type Epic that hold a task of the stop. `longestChain(stop)` is the number of tasks in the longest `blocked_by` path inside the stop.
- Route: `Route` gets `{ kind: "map"; at: { level: 0 }; params: MapParams }`. `parseHash("")`, `"#/"` and `"#/map"` give it. `MapParams` is parsed with zod at the boundary: `mine` (`"1"` or absent). `hrefs.map(at, params)` builds the hash. The old `home` route and its summary page are removed; the counts move to the map toolbar.
- `src/app/map/level0.ts`: `export function level0(ctx: Ctx, marks: MarksFile | null, params: MapParams): View`. A stop is a link to `#/map/<stop id>` (the next task builds that page; until then the link opens the not-found page). Each stop shows: its title, its description when it has one, the task count as a bar whose length is proportional to the count (never an area), the owner count with the word `you` and an icon, and its wave number. The first stop that has an owner task gets the badge `Start here`. Under the stops, one progress line `<a> of <t> issues approved, <s> stale`, from the marks. Arrows show the order. At 400 px wide the stops stack top to bottom.
- Focus: on `mouseenter` or `focus` of a stop, links to the stops it needs and unlocks are drawn as arcs with their counts, and the other stops are dimmed. Motion runs only under `@media (prefers-reduced-motion: no-preference)`.
- Colour: a stop's hue comes from its index in a table of 8 hues in `public/app.css` (custom properties `--wave-0` to `--wave-7`), repeated after 8; every stop also has an icon from `icons.ts` chosen by its index, and its title as text.
- Fixture: `fixtures/draft-roadmap/`, a hand-written draft for the map and the later views, checked by `taskrock check fixtures/draft-roadmap --json` of the pinned version: `plan.toml` with 3 milestones (`W0 Decisions` wave 0, `W1 First` wave 1, `W2 Second` wave 2); 2 Initiatives, 4 Epics, 14 Tasks of which 3 are Owner tasks in `W0 Decisions`; blockers inside a wave and across waves; sections as in `draft-good`. Also `fixtures/draft-roadmap.check.json` (its output). The CI job `contract` diffs this file too.
- `scripts/shoot-map.ts`: change it to take `<base url> [out dir]`, open `#/map` in headless Chrome (`CHROME` environment variable or the macOS default path) at 400, 700 and 1280 px, in light and in dark, save `map-l0-<width>-<scheme>.png`, and fail on a console error, a page exception or a horizontal overflow. Keep its shape; drop the shots of levels that do not exist.
- Tests, in `test/map-data.test.ts` and `test/level0.test.ts`: stops in wave order and in plan order when no milestone has a wave; a stop with no task is dropped; the issues with no milestone form the last stop; `links` counts across stops; `longestChain` on the fixture; the bar length is proportional (3 tasks and 6 tasks give a 1 to 2 ratio); `Start here` is on the first stop with an owner task and only there; the progress line counts stale marks; `parseHash("#/map?mine=2")` gives the default params.

## Steps

1. Write the fixture and the tests.
2. Write `map/data.ts`.
3. Add the route and the params.
4. Write `level0.ts`, the styles and the focus behaviour.
5. Update `scripts/shoot-map.ts`.
6. Run the Done when commands.
7. List in the pull request each mutation and the test it turned red: count the parents as tasks; sort by title; badge every stop.

## Done when

- [ ] `bun run check` exits 0
- [ ] `taskrock check fixtures/draft-roadmap --json | diff - fixtures/draft-roadmap.check.json` exits 0 with no output
- [ ] `( bun src/cli.ts fixtures/draft-roadmap --port 4195 & P=$!; for i in $(seq 50); do curl -sf http://127.0.0.1:4195/api/draft > /dev/null && break; sleep 0.2; done; bun scripts/shoot-map.ts http://127.0.0.1:4195/ "$(mktemp -d)"; S=$?; kill $P; exit $S )` exits 0 (six pictures, no console error, no overflow)
- [ ] `grep -rn "W1a\|Atlas\|Panoptes" src public` exits 1 with no output

## Out of scope

- Level 1, level 2 and the task card (the next task).
- Any text that belongs to one plan.
