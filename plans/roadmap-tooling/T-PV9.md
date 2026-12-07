+++
key = "T-PV9"
title = "The timeline: bars, the critical path and a verdict for each release"
type = "Task"
repo = "tailrocks/taskrock-review"
parent = "E-PREVIEW"
blocked_by = ["T-PV8"]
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

`#/timeline` shows a computed Gantt chart with lanes by wave or by repository, a red line at the target date, the critical path, a verdict chip for each release, the repositories that are bottlenecks, and an honest footer. The big picture (`#/map`) shows the chips under its stops.

## Decisions already made

- `VISUAL-DESIGN.md` records the refinement, in its section 3 row I: a bar may appear only when it is computed from stored `size`, lane and wait values; it is labelled `estimate`; it shows a range from the `fast` to the `slow` scenario; no date is typed by hand. Add that text in this task.
- Route: `Route` gets `{ kind: "timeline"; params: { by: "wave" | "repo"; scenario: "fast" | "plan" | "slow"; lanes: ReadonlyMap<string, number> } }`, parsed with zod (`by` default `wave`, `scenario` default `plan`, `lanes` a list `repo:+n` such as `ChainArgos/platform:+1`). The URL holds every control.
- `src/app/timeline/model.ts` (pure): `export function timelineModel(preview: Preview, report: Report, params): TimelineModel`. It builds the `SchedTask` list from the leaf tasks (owner tasks are those with `routing.agent` `Owner`), runs `schedule` for the three scenarios, and returns the bars (`plan` as the solid part and the range to `slow` as the lighter part), the lane rows, the critical path steps with their sizes, the verdict of each release for each scenario (`plan` shown, `fast` to `slow` as the range), the three busiest repositories with the busy share and a flag above 85 percent, and the waits as separate wavy bars labelled `wall clock, not agent time`.
- The preview comes from `GET /api/preview`. When the schedule is `Err(unsized)`, the page shows the message `<n> tasks have no size; verdict unavailable` and the list of the first 20 keys, and draws no bar. A flat size is not used by the page.
- `src/app/timeline/view.ts`: SVG drawn by hand. The x axis is days from the start date with week ticks and date labels computed by `dayToDate`; the red vertical line is the target date with its label; bars are rounded rectangles; the critical path is one thick connected line through its bars and a numbered strip under the chart (owner steps in the owner hue and the word `you`). The toggle `By wave` and `By repo` and the scenario switch are links that change the URL. A bottleneck row has a button `+1 lane` that adds `repo:+1` to the URL and reschedules at once (no request).
- Verdict chips: `fits, <n> days slack` with a tick; `at the edge, <n> days` with a warning sign; `misses by <n> days` with a cross; `unavailable` grey; every chip has a word and an icon.
- Footer: `Estimate from size, lanes and waits in _shared/estimate.toml; no date in this view was typed in.`
- The map's level 0 shows a verdict chip under each stop that has a wave, from the same model; with no `estimate.toml` it shows none.
- Tests, in `test/timeline-model.test.ts` and `test/timeline-view.test.ts`: on `fixtures/preview` with sizes the model has a bar for each task and the range ends later than the solid part; `+1 lane` shortens a fan-out repo and leaves a `fixed` repo alone; unsized tasks give the unavailable message and no bar; the chips for slack 3, 2 and -1; the critical path strip has the owner step marked; `parseHash` round-trips `by`, `scenario` and `lanes`; a bad scenario is `notfound`; the footer text is present; no `Date.now` is used in the model.
- `scripts/shoot-map.ts` shoots `#/timeline` and `#/timeline?by=repo` at 400, 700 and 1280 px in light and dark.

## Steps

1. Write the tests.
2. Write `timeline/model.ts`.
3. Add the route and `timeline/view.ts`.
4. Add the chips to level 0 of the map.
5. Write the `VISUAL-DESIGN.md` text and the shots.
6. Run the Done when commands.
7. List in the pull request each mutation and the test it turned red: draw a bar without a size; type a date; colour alone for the verdict.

## Done when

- [ ] `mise exec -- bun run check` exits 0
- [ ] `( mise exec -- bun src/cli.ts fixtures/preview --port 4200 & P=$!; for i in $(seq 100); do curl -sf http://127.0.0.1:4200/api/preview | jq -e '.state.kind == "ready"' > /dev/null && break; sleep 0.3; done; bun scripts/shoot-map.ts http://127.0.0.1:4200/ "$(mktemp -d)"; S=$?; kill $P; exit $S )` exits 0
- [ ] `grep -c 'no date in this view was typed in' src/app/timeline/view.ts` prints `1`
- [ ] `grep -c 'computed from' VISUAL-DESIGN.md` prints `1` or more

## Out of scope

- Other views.
- Editing `estimate.toml` in the app.
