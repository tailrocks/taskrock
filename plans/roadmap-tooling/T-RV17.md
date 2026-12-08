+++
key = "T-RV17"
title = "Journeys and accessibility for every route"
type = "Task"
parent = "E-REVIEW"
blocked_by = ["T-RV8", "T-RV9", "T-RV10", "T-RV11"]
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

A test fails when any route of the app has a console error, a sideways scroll at 320, 400 or 1280 px, a target under 24 px, an axe violation of impact serious or critical in light or dark, a lost focus after a dialog or menu closes, or a link that is told apart from text by colour alone. The known accessibility defects of the prototype are fixed.

## Decisions already made

- Package root: `packages/taskrock-review/` of `tailrocks/taskrock`. Every relative path below is relative to it and every command runs in it. `taskrock` means the binary of this checkout: run `cargo build --locked -p taskrock` once at the repository root and put `<repository root>/target/debug` first on `PATH`. The tests find the binary through `test/helpers/taskrock.ts`, and the environment variable `TASKROCK_BIN` overrides its path.
- The prototype is the commit with the subject `chore(review): import the review page prototype` (find it with `git log --grep '^chore(review): import the review page prototype' --format=%H main`). It holds the review page of the roadmap session in the layout of its snapshot: flat `src/`, `server/`, `test/` and `scripts/`. Read a file with `git show <that commit>:packages/taskrock-review/<path>`. A task ports from it: copy a file, adapt it to the types of this package and split it when it is over 400 lines. A behavior that a test of the prototype checks must still be checked by a test of this package; the task names those tests.
- Port `scripts/cdp.ts` and the harness of `test/journey.ts` into `test/helpers/browser.ts`: it finds Chrome (`CHROME`, the macOS default path, then `google-chrome`, `google-chrome-stable`, `chromium` and `chromium-browser` on `PATH`, the names that a Linux runner has), starts `startServer` on port 0 over a copy of a fixture in a temporary folder, drives the page over CDP, and always stops both; when Chrome is missing the test fails with `Chrome is required: set CHROME`. The harness runs inside `bun test`, so `bun run check` includes every journey.
- `test/journeys/all-routes.test.ts` builds the list of routes from `hrefs` (every kind of `Route` has at least one address) and, for each route, at 320, 400, 700 and 1280 px, in light and dark: no console error or exception, no horizontal scroll inside `#main` or the header, no interactive target under 24 by 24 CSS pixels, an axe run (the `axe-core` package, added with `bun add -d axe-core`) with no violation of impact serious or critical, the heading structure has one `h1`, every region has a name. A route kind without an address in the test fails the test, so a new route cannot skip it.
- Fix what the prototype's reviews found, each with the check that failed: links in running text are underlined (contrast of link to body text is not the only signal); the focus ring is visible everywhere and a sticky header never hides it (`scroll-padding-top`); the legend and axis labels stay readable at 320 and 400 px (wrap, every second axis label); field borders and chips reach 3:1 and 4.5:1 text contrast in both schemes; chips are at least 24 px tall; an empty ring or decoration has `aria-hidden`; duplicate `aside` landmarks are labelled; `.rv-wave-v`-style long values wrap at 320 px. Duplicate CSS blocks that patch one rule twice are folded.
- Focus: every flow that closes a drawer, dialog, menu, tour or banner returns focus to its opener through `restoreFocus`; a test opens and closes each one by keyboard and asserts `document.activeElement`.
- Tests also cover the rules of the first task: `scripts/line-limits.allow.json` is empty at the end of this task (the allow list may only shrink, and every large file of the prototype has been split).

## Steps

1. Port the harness; write `all-routes.test.ts`; it fails on the known defects.
2. Fix the defects one by one.
3. Run the Done when commands.
4. List in the pull request each mutation and the test it turned red: remove one underline rule; hide one focus ring; add a route with no test address.

## Done when

- [ ] `bun run check` exits 0
- [ ] `bun test test/journeys` exits 0 with Chrome installed and its summary has no `fail`
- [ ] `jq -e 'length == 0' scripts/line-limits.allow.json` exits 0
- [ ] `mise run check` exits 0

## Out of scope

- New views or new data.
