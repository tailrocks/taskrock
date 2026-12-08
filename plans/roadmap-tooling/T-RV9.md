+++
key = "T-RV9"
title = "The plan chart: parallel work, blockers and what each task unlocks"
type = "Task"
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

`#/plan` draws the dependency chart of the draft: rows for the parts (Simple) or the milestones and epics (Advanced), an x axis of dependency steps computed from the real `blocked_by` edges, bars that overlap where work can run in parallel, and a panel that names what a selected bar waits for and what it unlocks. It works on the ChainArgos shape (about 860 issues in 19 plans, and a generated draft of about 1,000) without a slow page, and it draws no date.

## Decisions already made

- Vocabulary (round 3): a `part` is the `Part` of the task `The domain model, one facts module, the names table and the router`: a wave (one for each milestone when the draft has no wave), addressed by its `id` (`w3`, or `m0`) and holding the issues whose approval part it is, containers included. Where this task says `#/part/<key>`, an ask keyed by an Epic or by a root Initiative, or the Epic of a part, read `#/part/<id>`, an ask keyed by the part `id`, and an `Area` (an Epic of a root Initiative). The Epic-level blocks of the executive view are areas.
- Package root: `packages/taskrock-review/` of `tailrocks/taskrock`. Every relative path below is relative to it and every command runs in it. `taskrock` means the binary of this checkout: run `cargo build --locked -p taskrock` once at the repository root and put `<repository root>/target/debug` first on `PATH`. The tests find the binary through `test/helpers/taskrock.ts`, and the environment variable `TASKROCK_BIN` overrides its path.
- The prototype is the commit with the subject `chore(review): import the review page prototype` (find it with `git log --grep '^chore(review): import the review page prototype' --format=%H main`). It holds the review page of the roadmap session in the layout of its snapshot: flat `src/`, `server/`, `test/` and `scripts/`. Read a file with `git show <that commit>:packages/taskrock-review/<path>`. A task ports from it: copy a file, adapt it to the types of this package and split it when it is over 400 lines. A behavior that a test of the prototype checks must still be checked by a test of this package; the task names those tests.
- Port `src/gantt.ts` (754 lines), its row windowing, its panel and the plan tests of `test/plan.test.ts`, onto the model of `T-RV5`. Split into `src/app/plan/{chart,rows,panel,state,steps}.ts`, each at most 400 lines; the chart's behavior stays: only the rows in view are drawn (a window of about 40), a selection, a toggle, the zoom and the longest path are patched in place, no row carries an address in a data attribute, the page of a fully open chart stays under 70 KB of HTML.
- The step of a task is one plus the longest chain of its blockers (leaves only; a container takes its leaves' range). The prototype removed 57 "relaxed" edges before computing steps; this package has no side file: the draft's `blocked_by` values are the only graph, and a blocker that is not real is deleted in the draft.
- URL state (`Route` gets `{ kind: "plan"; params }`; parsed with zod at the boundary): `by` (`part`, `milestone`, `repo`), `shut` and `open` (lists of keys), `sel` (a key), `z` (`fit` or `wide`), `path` (`1` shows the longest path; default off), `mine` (`1` shows only owner tasks). Expanding or collapsing a row and changing the selection use `replaceState`; only choosing another bar's page pushes history.
- One title line and one sentence above the chart, then the chart; the controls Dates (added by the timeline task), Steps, Zoom, Expand and Needs you sit in one `View` menu; the word `estimate` is printed once, not in every bar; the legend lists only marks that are visible; the keyboard hint lives in the help dialog. A selected bar opens a panel that is sticky and capped at about 40 percent of the height (or sits beside the chart on wide screens) and does not push the chart below the fold.
- Accessibility: roving tabindex on the rows (not one tab stop per chevron); `Esc` clears the selection and focuses the part row; Enter on a bar moves focus to the panel heading; `aria-rowcount` on the windowed region; `scroll-padding-top` so the sticky header never hides focus; the legend text is visible at every width (wrap it, do not hide it); at 400 px the page shows a list with the finish of each part and the chart behind a button. A view transition that fails is caught.
- The facts this page shows come from `facts` and the model only. The step count, the number of tasks that can start now and the longest path are computed by `src/model/steps.ts` (pure) and tested.
- Port these tests with their titles intact where they apply to any data: from `test/plan.test.ts` the cases that check step math, every link going backwards, and the row counts, rewritten on `fixtures/draft-roadmap` and on a generated draft of about 1,000 issues; from `test/journeys/core.test.ts`: "a mode switch keeps your place; Plan keeps its selection"; "focus stays on the control after Collapse all and Wide; following a name in the panel focuses its row"; "plan rows carry no addresses". New: steps on a chain of three, on a diamond, on a leaf with a blocker that is a container; the panel lists `waits for` and `unlocks` with the blocking task's own steps; Back leaves the page instead of undoing an expand; the generated page of about 1,000 issues renders its first screen in under 1 second on the test machine and its HTML stays under the limit; axe smoke check; no sideways scroll at 400 px.

## Steps

1. Write the tests; port the plan tests.
2. Write `steps.ts`, then port and split the chart, rows, panel and state.
3. Run the Done when commands.
4. List in the pull request each mutation and the test it turned red: use relaxed edges; draw every row; push history on expand; hide the legend text at 400 px.

## Done when

- [ ] `bun run check` exits 0
- [ ] `bun test test/steps.test.ts test/plan-chart.test.ts` exits 0 and its summary has no `fail`
- [ ] `bun test test/journeys/plan.test.ts` exits 0 with Chrome installed
- [ ] `test "$(ls src/app/plan/*.ts | wc -l | tr -d ' ')" -ge 5 && wc -l src/app/plan/*.ts | awk '$2 != "total" && $1 > 400' | wc -l` prints `0` (the five files of the split exist, and none is over 400 lines)
- [ ] `test -s src/app/plan/chart.ts && ! grep -rn "relaxed" src` exits 0 with no output
- [ ] `mise run check` exits 0

## Out of scope

- Dates, the schedule and the verdict (the timeline tasks).
- The dependency map (its own task).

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
