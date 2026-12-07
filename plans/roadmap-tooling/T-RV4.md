+++
key = "T-RV4"
title = "A model, a router and a shell built on the draft report"
type = "Task"
repo = "tailrocks/taskrock-review"
parent = "E-REVIEW"
blocked_by = ["T-RV3"]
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

The browser app boots from `GET /api/draft`, builds a model of the issues, and shows a shell with a header, a banner for findings, and the pages `#/` (a plan summary), `#/findings` and a not-found page. Each route has pending, error and not-found states. The code of the old ChainArgos data model is gone.

## Decisions already made

- Delete with `git rm`: `src/app/map.ts`, `map-edges.ts`, `mapdata.ts`, `map-content.ts`, `proposal.ts`, `tour.ts`, `schema.ts`, `issue.ts`, `review.ts`, `review-ui.ts`, `reviews.ts`. The map, the issue page and the review list are rewritten by the next tasks; the old code is in the first commit of the repository (`git rev-list --max-parents=0 HEAD`) and may be read there, never copied back as a whole. Keep `html.ts`, `icons.ts`, `md.ts`, `ui.ts`, `chrome.ts`; rewrite `ctx.ts`, `model.ts`, `router.ts` and `main.ts`.
- `src/app/model.ts`: `export type IssueKey = string & { readonly __brand: "IssueKey" }`; `export type Issue = Report["issues"][number]`; `export interface Model { readonly report: Report; readonly byKey: ReadonlyMap<IssueKey, Issue>; readonly children: ReadonlyMap<IssueKey, readonly Issue[]>; readonly blockers: (issue: Issue) => readonly Issue[]; readonly unblocks: (issue: Issue) => readonly Issue[]; readonly milestones: readonly MilestoneNode[] }` and `buildModel(report: Report): Model`. `MilestoneNode` is `{ title, description, wave, issues }`, sorted by wave (a missing wave sorts after the others), then by the order in `plan.milestones`. `blockers` returns only the blockers that are keys of the draft; a link value is skipped. `isOwner(issue)` is `issue.routing.agent === "Owner"`.
- `src/app/router.ts`: `export type Route = { kind: "home" } | { kind: "findings" } | { kind: "notfound"; path: string }`; `export function parseHash(hash: string): Route` is pure and never throws (a bad percent escape is `notfound`); `export const hrefs = { home: "#/", findings: "#/findings" }`. Later tasks add variants; the `switch` over `Route` in `main.ts` has no `default` so the compiler lists the missing case.
- `src/app/ctx.ts`: `export interface Ctx { readonly info: { folder: string; taskrock: string }; readonly state: DraftState; readonly model: Model | null }` (`model` is null when `state.kind` is `error`).
- `src/app/main.ts`: on load it fetches `/api/info` and `/api/draft`, then polls `/api/draft` every 2 seconds and re-renders when `version` changes. States: pending (a skeleton of the page), error (`state.kind === "error"`: the message and the sentence `Fix the draft and save the file; this page reloads itself`), and ok/findings. For `findings` a banner says `<n> findings` and links to `#/findings`.
- Pages: `#/` shows the plan id, repository, counts by type (Initiative, Epic, Task, Bug, Feature), the owner-task count, and a table of milestones with wave, title, description and issue count. `#/findings` lists each finding with file, key and message (a key links to `#/issue/<key>` only after the issue page exists, so for now it is plain text). The not-found page names the bad path and links to `#/`.
- Tests, in `test/`: `model.test.ts` on `fixtures/draft-good.check.json` (counts, children, blockers, unblocks, milestone order, a draft whose milestones have no wave keeps the plan order); `router.test.ts` (`""`, `"#/"`, `"#/findings"`, `"#/x/y"` and `"#/%E0%A4%A"`); `views.test.ts` (each page function returns HTML text: the summary holds the plan id, the findings page lists every finding message, the error state holds the message, the not-found page holds the path). Use `happy-dom` only where the DOM is needed: add it with `bun add -d happy-dom`.

## Steps

1. Delete the old files.
2. Write the tests.
3. Write `model.ts`, `router.ts`, `ctx.ts`.
4. Write the pages and `main.ts`.
5. Run the Done when commands.
6. List in the pull request each mutation and the test it turned red: sort a missing wave first; include link blockers; throw on a bad escape.

## Done when

- [ ] `bun run check` exits 0
- [ ] `git ls-files src/app | grep -E '/(map|mapdata|map-edges|map-content|proposal|tour|schema|issue|review|review-ui|reviews)\.ts$'` exits 1 with no output
- [ ] `grep -rn "ChainArgos\|chainargos" src public test` exits 1 with no output
- [ ] `( bun src/cli.ts fixtures/draft-good --port 4193 & P=$!; for i in $(seq 50); do curl -sf http://127.0.0.1:4193/app.js > /dev/null && break; sleep 0.2; done; curl -s http://127.0.0.1:4193/app.js | wc -c; kill $P )` prints a number above 1000

## Out of scope

- The issue page, the map and the review list.
- Marks in the browser.
