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
`counts.by_type.Task`. Git history can be unavailable outside a checkout.
An incomplete history stops publication.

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
The overview counts only tasks. The blocked milestone tracks the late fold
task, so it appears separately. In a project or Tasks, press `/` to find a
task and Enter to open the first result. If the status filter hides all
matches, choose **Show matches in all states** to keep your other filters.
Back restores the filtered list.

The second command-line example creates a fictional snapshot for exercising
the renderer. It has 200 tasks, 12 projects and 18 milestones. It supplies
the fields the renderer consumes and does not test the Markdown reader.

Overview starts with blocked tasks when there are any. Each task belongs
to one status. A late task can also be blocked. The date views count those
same tasks separately. Tomorrow means the next calendar day in the plan
zone. Due in 24h starts at the snapshot instant. The seven-day view includes
the rest of today and the next six calendar days. Blockers are ranked by
distinct waiting tasks, then by deadline. Next picks an actionable blocker
first. The board scrolls each status column independently. On a phone,
swipe across the board to reach the other columns.

The roadmap includes the cutoff and every day from the first event to
the last, including today. Spans over 120 days use equal columns of one
or more weeks. Completed work appears on its completion date. Open work
appears on its deadline. The Done count includes legacy completions with
an unrecorded observer. The status menu counts those separately and the
Verified filter excludes them.

Projects also lists epics without a project. The Blockers count includes
tasks on hold without a prerequisite. A held task that blocks another task
counts once. Milestones has a Late view at `#/milestones?state=late`.

The Tasks list opens on Open and shows 25 rows per page. Group headings
count all matching tasks across pages. Search checks task titles and keys. Open tasks sort
by deadline and completed tasks by most recent completion. Use ↑ or ↓ on a
row link to move between tasks. The Details button opens Relationships in
a side panel. Escape closes it and returns to the same row.

[Primer and Octicons licences](PRIMER-LICENSES.md) also travel in the HTML.
The generator inlines Primer Primitives, Primer CSS base, buttons, labels,
forms and Markdown, and the Octicons used by the page. Local rules arrange
the UnderlineNav, Counter, State, ProgressBar, Timeline and Projects views.
