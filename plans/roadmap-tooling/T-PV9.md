+++
key = "T-PV9"
title = "The timeline: bars, the critical path and a verdict for each release"
type = "Task"
parent = "E-TIME"
blocked_by = ["T-PV8", "T-RV9", "T-RV8"]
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

- Vocabulary (round 3): a `part` is the `Part` of the task `The domain model, one facts module, the names table and the router`: a wave (one for each milestone when the draft has no wave), addressed by its `id` (`w3`, or `m0`) and holding the issues whose approval part it is, containers included. Where this task says `#/part/<key>`, an ask keyed by an Epic or by a root Initiative, or the Epic of a part, read `#/part/<id>`, an ask keyed by the part `id`, and an `Area` (an Epic of a root Initiative). The Epic-level blocks of the executive view are areas.
- Package root: `packages/taskrock-review/` of `tailrocks/taskrock`. Every relative path below is relative to it and every command runs in it. `taskrock` means the binary of this checkout: run `cargo build --locked -p taskrock` once at the repository root and put `<repository root>/target/debug` first on `PATH`. The tests find the binary through `test/helpers/taskrock.ts`, and the environment variable `TASKROCK_BIN` overrides its path.
- `docs/VISUAL-DESIGN.md` records the refinement, in its section 3 row I: a bar may appear only when it is computed from stored `size`, lane and wait values; it is labelled `estimate`; it shows a range from the `fast` to the `slow` scenario; no date is typed by hand. Add that text in this task.
- Route: `Route` gets `{ kind: "timeline"; params: { by: "wave" | "repo"; scenario: "fast" | "plan" | "slow"; lanes: ReadonlyMap<string, number> } }`, parsed with zod (`by` default `wave`, `scenario` default `plan`, `lanes` a list `repo:+n` such as `ChainArgos/platform:+1`). The URL holds every control.
- `src/app/timeline/model.ts` (pure): `export function timelineModel(snapshot: Ready, params): TimelineModel`. It builds the `SchedTask` list from the leaf tasks (owner tasks are those with `routing.agent` `Owner`), runs `schedule` for the three scenarios, and returns the bars (`plan` as the solid part and the range to `slow` as the lighter part), the lane rows, the critical path steps with their sizes, the verdict of each release for each scenario (`plan` shown, `fast` to `slow` as the range), the three busiest repositories with the busy share and a flag above 85 percent, and the waits as separate wavy bars labelled `wall clock, not agent time`.
- The data comes from `GET /api/snapshot` (the report with its sizes and the `estimate` of one version). When the schedule is `Err(unsized)`, the page shows the message `<n> tasks have no size; verdict unavailable` and the list of the first 20 keys, and draws no bar. A flat size is not used by the page.
- `src/app/timeline/view.ts`: SVG drawn by hand. The x axis is days from the start date with week ticks and date labels computed by `dayToDate`; the red vertical line is the target date with its label; bars are rounded rectangles; the critical path is one thick connected line through its bars and a numbered strip under the chart (owner steps in the owner hue and the word `you`). The toggle `By wave` and `By repo` and the scenario switch are links that change the URL. A bottleneck row has a button `+1 lane` that adds `repo:+1` to the URL and reschedules at once (no request).
- Verdict chips: `fits, <n> days slack` with a tick; `at the edge, <n> days` with a warning sign; `misses by <n> days` with a cross; `unavailable` grey; every chip has a word and an icon.
- Footer: `Estimate from size, lanes and waits in _shared/estimate.toml; no date in this view was typed in.`
- The Overview shows a verdict chip under each part (wave) of the draft and a year-end block (`Fits by 31 Dec`, `Stretch`, `2027`, with the `## Year end` text of `story.md` when it exists), from the same model, and shows both paces with equal weight; with no `estimate.toml` it shows none. The Plan chart (`T-RV9`) gets a `Dates` view in its `View` menu whose x axis is the schedule, in days from the start date.
- Tests, in `test/timeline-model.test.ts` and `test/timeline-view.test.ts`: on `fixtures/draft-roadmap` (it has sizes and `_shared/estimate.toml`) the model has a bar for each task and the range ends later than the solid part; `+1 lane` shortens a fan-out repo and leaves a `fixed` repo alone; unsized tasks give the unavailable message and no bar; the chips for slack 3, 2 and -1; the critical path strip has the owner step marked; `parseHash` round-trips `by`, `scenario` and `lanes`; a bad scenario is `notfound`; the footer text is present; no `Date.now` is used in the model.
- `scripts/shoot-map.ts` shoots `#/timeline` and `#/timeline?by=repo` at 400, 700 and 1280 px in light and dark.

## Steps

1. Write the tests.
2. Write `timeline/model.ts`.
3. Add the route and `timeline/view.ts`.
4. Add the chips to level 0 of the map.
5. Write the `docs/VISUAL-DESIGN.md` text and the shots.
6. Run the Done when commands.
7. List in the pull request each mutation and the test it turned red: draw a bar without a size; type a date; colour alone for the verdict.

## Done when

- [ ] `mise exec -- bun run check` exits 0
- [ ] `( mise exec -- bun src/cli.ts fixtures/draft-roadmap --port 4200 & P=$!; for i in $(seq 100); do curl -sf http://127.0.0.1:4200/api/snapshot | jq -e '.estimate != null' > /dev/null && break; sleep 0.3; done; bun scripts/shoot-map.ts http://127.0.0.1:4200/ "$(mktemp -d)"; S=$?; kill $P; exit $S )` exits 0
- [ ] `grep -c 'no date in this view was typed in' src/app/timeline/view.ts` prints `1`
- [ ] `grep -c 'computed from' docs/VISUAL-DESIGN.md` prints `1` or more

## Out of scope

- Other views.
- Editing `estimate.toml` in the app.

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
