+++
key = "T-RV5"
title = "The domain model, one facts module, the names table and the router"
type = "Task"
parent = "E-REVIEW"
blocked_by = ["T-RV2"]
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

The browser app boots from `GET /api/snapshot`, builds a model of the issues, and shows a shell with a header, the plan health strip slot, and a not-found page, with pending, error and not-found states. Every number the pages show comes from one `facts` function; every name comes from one table; every address is parsed once at the route boundary.

## Decisions already made

- Package root: `packages/taskrock-review/` of `tailrocks/taskrock`. Every relative path below is relative to it and every command runs in it. `taskrock` means the binary of this checkout: run `cargo build --locked -p taskrock` once at the repository root and put `<repository root>/target/debug` first on `PATH`. The tests find the binary through `test/helpers/taskrock.ts`, and the environment variable `TASKROCK_BIN` overrides its path.
- The prototype is the commit with the subject `chore(review): import the review page prototype` (find it with `git log --grep '^chore(review): import the review page prototype' --format=%H main`). It holds the review page of the roadmap session in the layout of its snapshot: flat `src/`, `server/`, `test/` and `scripts/`. Read a file with `git show <that commit>:packages/taskrock-review/<path>`. A task ports from it: copy a file, adapt it to the types of this package and split it when it is over 400 lines. A behavior that a test of the prototype checks must still be checked by a test of this package; the task names those tests.
- Why: the prototype counted tasks three ways (849, 870, 888), named one thing five ways (part, wave, step, outcome, task group) and parsed addresses in several places. This task is the single definition; later tasks import it and never recount.
- `src/model/model.ts` (pure, no DOM): `export type IssueKey = string & { readonly __brand: "IssueKey" }`; `export type Issue = Report["issues"][number]`; `export interface Model { readonly report: Report; readonly byKey: ReadonlyMap<IssueKey, Issue>; readonly children: ReadonlyMap<IssueKey, readonly Issue[]>; readonly roots: readonly Issue[]; readonly blockers: (issue: Issue) => readonly Issue[]; readonly unblocks: (issue: Issue) => readonly Issue[]; readonly milestones: readonly MilestoneNode[]; readonly parts: readonly Part[]; readonly leaves: readonly Issue[] }` and `buildModel(report: Report): Model`. A leaf is an issue with no child. `MilestoneNode = { title, description, wave | null, issues }`, sorted by `wave` when milestones have one (a missing wave sorts after), then by the order of `plan.milestones`. `blockers` returns only blockers that are keys of the draft; a link value is skipped. `isOwner(issue)` is `issue.routing.agent === "Owner"`. A part is an Epic whose parent is a root Initiative; when the draft has more than one root Initiative a part is a root Initiative; an Epic outside every Initiative is a part named by itself. `Part = { issue: Issue; leaves: readonly Issue[] }` (the leaves under it, any depth).
- `src/model/facts.ts`: `export interface Facts { issues: number; leaves: number; byType: Record<Type, number>; ownerTasks: number; parts: number; findings: { error: number; warning: number }; approved: number; stale: number; unmarked: number; change: number; question: number; asks: number; orphans: number; partsApproved: number }` and `facts(model: Model, marks: MarksView): Facts`. Counting rules, written as code comments and tests: `issues` is every issue of the report, `leaves` every issue with no child, a cut or deferred task does not exist in a draft (a draft has only what will be created); a part is approved when every issue under it, the part included, has a mark `approved` at its current hash and the part has no open ask; the progress sentence everywhere is `<approved> of <issues> issues approved, <partsApproved> of <parts> parts approved`; one `Facts` per render, passed down, never recomputed by a view. A contract test renders the Overview and the Review page and requires the same numbers in both.
- `src/model/names.ts`: `export const NAMES = { part: "part", milestone: "milestone", issue: "issue", task: "task", ownerTask: "answer you owe", ... } as const` and `export function plural(word: keyof typeof NAMES, n: number): string`. Part is the owner's word; `wave` is a small tag on a milestone and never a noun in a sentence; `task group` appears only in Advanced detail. A test greps `src/app` for the words `wave`, `step` and `outcome` used as nouns outside `names.ts` and the plan chart's axis label.
- `src/model/queue.ts`: `export interface Gate { readonly issue: Issue; readonly unblocks: number; readonly unblocksParts: readonly Part[] }` and `decisionQueue(model: Model): readonly Gate[]`: the owner tasks sorted by `unblocks` descending, then by key. `unblocks` counts the leaves that cannot start until the gate closes: leaves that name it in `blocked_by`, leaves of a container that names it, and everything reachable from those through the same rule, without counting a leaf twice; owner tasks are counted too. The Overview and the decision queue page read this function only.
- `src/model/health.ts`: `health(report: Report): { readonly errors: number; readonly warnings: number; readonly incomplete: boolean; readonly byRule: readonly { rule: string; count: number; severity: "error" | "warning" }[] }`.
- `src/app/router.ts`: `export type Route` is a discriminated union: `{ kind: "home" }`, `{ kind: "findings" }`, `{ kind: "notfound"; path: string }`; later tasks add variants (`part`, `plan`, `map`, `issue`, `milestones`, `milestone`, `review`, `queue`, `applied`, `timeline`) and the `switch` over `Route` in `main.ts` has no `default`, so the compiler lists the missing case. `parseHash(hash: string): Route` is pure and never throws (a bad percent escape is `notfound`); query parameters are parsed with zod at this boundary and an unknown value is `notfound` with the message that names it; `hrefs` builds every address, and a test round-trips `parseHash(hrefs.x(...))` for each. `mode` (Simple or Advanced) stays a viewer preference like the theme, not a route.
- `src/app/main.ts` (at most 400 lines): on load it fetches `/api/info` and `/api/snapshot`, then long-polls `/api/snapshot/wait?after=<version>` and re-renders once per new version (one render path: no second re-render at boot, no whole-page rebuild for a mark). States: pending (a skeleton of the page), error (`state.kind === "error"`: the message and the sentence `Fix the draft and save the file; this page reloads itself`), ok and findings. For `findings` a banner says `<n> findings` and links to `#/findings`. A render error in one view never skips the header and navigation update (chrome updates sit outside the try). One focus helper `src/app/focus.ts` (`restoreFocus(opener)`) for every flow that closes a drawer, dialog or menu. Per-entry scroll: the scroll position is saved for each history entry and restored on Back and Forward.
- Pages: `#/` shows the plan id, repository, the `Facts` counts, the owner-task count and a table of milestones with their issue counts (the executive view replaces it in a later task); `#/findings` lists each finding with file, key, rule, severity and message (a key links to the issue page after that page exists). The not-found page names the bad path and links to `#/`.
- Fixture `fixtures/draft-roadmap/`, hand-written and checked by `taskrock check fixtures/draft-roadmap --json` of this checkout (`test/fixtures.test.ts` requires it to be `ok` and `complete`): `plan.toml` with 3 milestones in this order (`Decisions`, `First`, `Second`); 1 Initiative with the sections Outcome, Why, Risks (3 bullets), Not yet specified, Out of scope and Done when; 3 Epics in it; 14 Tasks, 3 of them Owner tasks (`agent = "Owner"`) in `Decisions`; blockers inside a milestone and across milestones; one Owner task that blocks 6 leaves; sections as in `draft-good`. A second fixture `fixtures/draft-roadmap-multi/` copies the shape of `crates/taskrock/fixtures/draft-multiplan` (3 root Initiatives).
- Tests: `test/model.test.ts` (counts, children, blockers, unblocks, milestone order with and without waves, parts for one root and for three roots, an Epic with no Initiative); `test/facts.test.ts` (each counting rule above; a stale mark is not approved; an open ask blocks the part); `test/queue.test.ts` (the gate with 6 leaves is first; a leaf behind two gates is counted once; a container that names a gate counts its leaves; ties by key); `test/health.test.ts`; `test/router.test.ts` (`""`, `"#/"`, `"#/findings"`, `"#/x/y"`, `"#/%E0%A4%A"`, every `hrefs` entry round-trips); `test/names.test.ts`; `test/views.test.ts` with `happy-dom` (the summary holds the plan id, the findings page lists every finding message, the error state holds the message, the not-found page holds the path; the two pages show the same numbers). Add `happy-dom` with `bun add -d happy-dom`. A browser journey `test/journeys/boot.test.ts` (the page boots on `fixtures/draft-roadmap`, no console error, no sideways scroll at 400 px, an axe smoke check with no serious violation).
- `src/model/marks-view.ts` (pure): `export interface MarksView { readonly marks: ReadonlyMap<IssueKey, { status: "approved" | "change" | "question"; hash: ContentHash; comment: string; updated: number; outdated: boolean; orphan: boolean }>; readonly asks: ReadonlyMap<IssueKey, { status: "change" | "question"; comment: string; updated: number }>; readonly plan: { readonly hash: string; readonly approved: boolean } }` and `emptyMarks(plan: string): MarksView`. `facts` and the views take this type; the marks API of `T-RV4` fills it. A mark is out of date when its `hash` differs from the issue's current `hash`, whatever the status.

## Steps

1. Write the fixtures and the tests.
2. Write `model.ts`, `facts.ts`, `names.ts`, `queue.ts`, `health.ts`.
3. Write `router.ts`, `focus.ts`, `main.ts`, the two pages and the shell (port `chrome.ts` use from the kept modules).
4. Run the Done when commands.
5. List in the pull request each mutation and the test it turned red: count a container as a leaf; count a leaf twice; recount in a view; sort a missing wave first; include link blockers; throw on a bad escape.

## Done when

- [ ] `bun run check` exits 0
- [ ] `taskrock check fixtures/draft-roadmap --json | jq -e '.ok and .complete and (.issues | length) == 18'` exits 0
- [ ] `bun test test/model.test.ts test/facts.test.ts test/queue.test.ts test/health.test.ts test/router.test.ts test/names.test.ts test/views.test.ts` exits 0 and its summary has no `fail`
- [ ] `bun test test/journeys/boot.test.ts` exits 0 with Chrome installed
- [ ] `grep -rn "ChainArgos\|chainargos" src public test` exits 1 with no output
- [ ] `mise run check` exits 0

## Out of scope

- The marks in the browser, the issue page, the executive view, the plan chart, the map and the review page (the next tasks).
