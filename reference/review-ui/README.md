# Review UI reference

This folder is the owner-approved reference for what the taskrock review UI must be. The owner approved the preview on 2026-12-08 (decision Z-D8). The source is the review page prototype at commit `c31c66a`, with the private plan data removed. It is a reference, not the product: it is outside the Cargo workspace. The required CI job **Review UI and offline roadmap** runs `mise run review-ui` from the repository root. It type-checks and builds this package, tests output paths and opens both plans offline in Chrome. It also runs the Rust command on a temporary copy of the print shop and opens its output in Chrome.

The data is the taskrock plan itself (`data/taskrock-review.json`, `proposal-taskrock.json`). `reference.config.json` serves only that plan.

## Interaction rules

These are the rules the owner approved. A change that breaks one is a regression.

- Zoom never changes the level. The wheel, pinch and the `+` and `-` buttons only scale the canvas.
- A click on a block selects it and opens the side panel. The panel shows what no block has room for: the full line, what the block waits for and unlocks, and the review actions.
- A click on a block title enters the block. This is the only way in. The title is a real link.
- A task group opens as a large dialog in the page. It has its own address (`?open=<group>`), so Back and Esc close it and the link can be shared.
- An issue is a standalone page (`#/issue/<plan>/<key>`), not a dialog. A task card in the dialog has an "Open as page" action.
- The logo goes home, to the map of the whole plan.
- Simple and Advanced appear only where the two modes differ. Map levels have no mode switch.
- The navigation reads Map, Plan, Review (and Milestones in Advanced).

## Screenshots

`screenshots/` holds the taskrock plan at 1440 and 390 px, light and dark, named `<view>-<width>-<theme>.png`:

- `map-1-plan`, `map-2-part`, `map-3-group-board`: the levels of the map. The taskrock plan has no area level; a plan with areas gets a `map-3-area` shot.
- `map-selected-panel`: a selected block with the side panel.
- `task-group-dialog`, `task-card`: the task-group dialog, and a task card open in it.
- `issue-page`, `plan`, `review`.

Regenerate them with `bun scripts/shoot-reference.ts http://127.0.0.1:4185/` while the server below runs. It needs Chrome.

## Run it

Needs [Bun](https://bun.sh).

```sh
cd reference/review-ui
bun install
bun run build
bun server.ts --config reference.config.json --port 4185
```

`bun run build` cleans only the default `dist/` directory. A custom output
directory keeps its other files, including older bundles. The server uses
the current manifest. The build refuses the project directory and its
ancestors, including paths through symbolic links.

Open `http://127.0.0.1:4185/`. Marks are stored in `data/reviews-taskrock.json`, which git ignores. `bun run check` type-checks the source.

## What was removed

The prototype had a second plan with private company data, and tests and scripts built on that data. They are not here. The tests, the plan generator and the performance script are in the prototype history only.

## Offline roadmap

Run `taskrock roadmap DIR` and open `DIR/ROADMAP.html` directly. It contains the plan text and proof,
so share it only with people who can read the plan. The report's evaluation
time sets “Today” and the next 24 hours. Opening a file never updates it.
The comment after the doctype gives the SHA-256 digest of the embedded JSON
before HTML escaping. If the browser lacks the plan zone or a timestamp uses
second 60, the page displays all times in UTC and says so. Second 60 carries
into the next minute, as it does in the reader.
The template contains the complete renderer. A reader needs only a browser.
With JavaScript off, the file shows the checked report as plain text.
Rebuild the template once after changing the renderer.

Run these commands from `reference/review-ui` with the fictional print-shop
report from the Markdown reader. Both examples take their clock and evidence
from the version 2 report. The renderer checks the task counts against
`counts.by_type.Task` (`Snapshot` in `src/roadmap/model.ts`). Git history can
be unavailable outside a checkout. An incomplete history does not stop
publication: `roadmap::run` prints the warnings and writes the page when the
check has no error, and the page names the files that could not be compared
(`pages` in `src/roadmap/pages.ts`). Their earlier deadlines were not checked.

```sh
bun install --frozen-lockfile --ignore-scripts
mkdir -p dist
bun scripts/roadmap-template.ts dist/template.html
cp dist/template.html ../../crates/taskrock/src/roadmap/template.html
bun scripts/roadmap.ts ../../crates/taskrock/fixtures/plan-markdown/print-shop.json dist/ROADMAP.html
bun scripts/roadmap-example.ts > dist/edition.json
bun scripts/roadmap.ts dist/edition.json dist/LARGE.html
bun scripts/check-roadmap.ts dist/ROADMAP.html dist/LARGE.html
```

The last command uses local Chrome with networking disabled for the page.
Pass a directory outside the repository as a third argument for screenshots.
The functions named below are in `src/roadmap/`.

The overview counts only tasks (`slices` in `overview.ts`, from `Snapshot.tasks`).
A milestone is not a task. A blocked milestone is listed under Other blocked
items on the Blockers page (`blockers` in `overview.ts`). On the Overview, in a
project or on Tasks, press `/` to find a task. Enter opens the first result
(`directory` in `client.ts`). If the status filter hides all matches, choose
**Show matches in all states** to keep your other filters (`update` in
`client.ts`). Back restores the filtered list, because the filters stay in the
address (`replace` in `client.ts`).

The second command-line example creates a fictional snapshot for exercising
the renderer. It has 200 tasks, 12 projects and 18 milestones. It supplies
the fields the renderer consumes and does not test the Markdown reader.

The Overview opens on the Blocked filter when any task is blocked. Otherwise
it opens on the status of the open task due first, or on Done when no task is
open (`directory` in `directory.ts`). Each task has one status (`Item.status`
in `model.ts`). A late task can also be blocked. Late means not Done and past
its deadline (`derive_items` in `report.rs`). The date views count the same tasks
separately, so one task can appear in several (`Snapshot.filters`).

Tomorrow means the next calendar day in the plan zone (`Snapshot.filters`).
If the browser does not know the zone, or the report has a leap second, days
and times use UTC (`displayTime` in `model.ts`). Due in 24h starts at the
snapshot instant. A task counts when it is open, not late, and due before the
snapshot plus 24 hours. A deadline exactly 24 hours away counts when its
fraction of a second is not after the snapshot's (`Snapshot.filters`). The
seven-day view includes the rest of today and the next six calendar days
(`Snapshot.filters`).

Blockers are ranked by the number of distinct open tasks that wait on them,
then by deadline (`Snapshot.blockers`). Next picks an actionable blocker
first. Then it picks an actionable task, then any blocker, then any open task
(`nextAction` in `overview.ts`). An actionable item is open, not Blocked, has
no hold and waits on nothing (`waiting_on` is empty). The board scrolls each status column
independently (`.rows section` in `roadmap.css`). On a phone, swipe across the
board to reach the other columns.

The roadmap covers every day from the earliest of today, the cutoff and the
task and milestone dates, to the latest of them (`roadmapAxis` in
`directory.ts`). Spans over 120 days use equal columns of one or more weeks
(`roadmapAxis`). Completed work appears on its completion date. Open work
appears on its deadline. Work with no such date appears in the Unscheduled
column (`eventDate` and `Snapshot.dayOffset` in `model.ts`).

The Done count includes legacy completions with an unrecorded observer
(`Evidence::classify` in `wire.rs`; `legacy` in `model.ts`). The status menu
lists them separately as Legacy completions (`controls` in `directory.ts`).
The Verified filter excludes them (`verified` in `model.ts`).

Projects also lists epics without a project (`projects` in `overview.ts`).
The Blockers count is the number of items that open tasks wait on, plus the
tasks that are Blocked and wait on nothing. A task in both groups counts once
(`Snapshot.blockerCount` and `Snapshot.held`). Milestones has a Late view at
`#/milestones?state=late`. It lists the open milestones that are late
(`milestones` in `overview.ts`; `navigate` in `client.ts`).

The Tasks list opens on Open and shows 25 rows per page (`directory` in
`directory.ts`; `update` in `client.ts`). Group headings count all matching
tasks across pages (`update`). Search checks task titles and keys, without
regard to case (`update`). Open tasks come first, earliest deadline first, and
open tasks with no deadline come last. Completed tasks follow, most recent
completion first (`taskOrder` in `model.ts`). While focus is in a row, ↑ or ↓
moves to the link of the previous or next row (the `keydown` handler in
`client.ts`). The Details button opens the task's details, with its
relationships, in a side panel (`directory` in `client.ts`). Escape closes the
panel. The browser normally returns focus to the Details button of the same
row. No code here sets that focus.

[Primer and Octicons licences](PRIMER-LICENSES.md) also travel in the HTML.
The generator inlines Primer Primitives, Primer CSS base, buttons, labels,
forms and Markdown, and the Octicons used by the page. Local rules arrange
the UnderlineNav, Counter, State, ProgressBar, Timeline and Projects views.
