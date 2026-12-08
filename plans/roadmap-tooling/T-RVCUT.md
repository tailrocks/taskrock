+++
key = "T-RVCUT"
title = "The cut simulator: untick a part and see the new finish"
type = "Task"
parent = "E-TIME"
blocked_by = ["T-PV9", "T-RV11"]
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

On the timeline page the owner can untick a part and see at once the new finish of every release for both paces, how many tasks disappear, and which kept tasks waited for the cut work. The choice is in the address, so it can be shared and reloaded, and it changes nothing in the draft.

## Decisions already made

- Package root: `packages/taskrock-review/` of `tailrocks/taskrock`. Every relative path below is relative to it and every command runs in it. `taskrock` means the binary of this checkout: run `cargo build --locked -p taskrock` once at the repository root and put `<repository root>/target/debug` first on `PATH`. The tests find the binary through `test/helpers/taskrock.ts`, and the environment variable `TASKROCK_BIN` overrides its path.
- `src/model/cut.ts` (pure): `cut(model: Model, off: ReadonlySet<IssueKey>): CutResult` where `off` holds part keys. `CutResult = { removed: readonly Issue[]; orphanedWaits: readonly { kept: Issue; waitedFor: Issue }[]; model: Model }`. A leaf under an `off` part is removed; a kept leaf that named a removed leaf in `blocked_by` loses that blocker and is listed in `orphanedWaits` (the owner decides whether the cut is real); containers with no leaf left are removed.
- `Route` of the timeline gets the parameter `off` (a comma-separated list of part keys, parsed with zod; an unknown key is the not-found page that names it). The page has one checkbox row for each part, ticked by default; unticking one writes `off` with `replaceState`.
- The schedule runs again on `cut().model` for the two paces (`schedule()` of the timeline task; no request); the page shows the new finish and the change against the full plan (`finishes 9 days earlier`), the number of removed tasks and owner tasks, the kept tasks that waited for cut work (each a link), and the release verdicts. A cut that leaves no task shows `Nothing left`. Words and icons, never colour alone. The cut is a view of the timeline page only: it never changes the Overview or any count of `facts`.
- Tests: `test/cut.test.ts` (removed leaves; orphaned waits listed once; a container with no leaf left is gone; cutting nothing returns the same schedule; cutting everything gives `Nothing left`); `test/cut-view.test.ts` (`happy-dom`: the finish line changes; `off` round-trips; an unknown key is not-found); journey `test/journeys/cut.test.ts` (untick a part, the page changes without a request to the server, reload keeps it; axe smoke check).

## Steps

1. Write the tests.
2. Write `cut.ts`, the route parameter and the view.
3. Run the Done when commands.
4. List in the pull request each mutation and the test it turned red: keep a removed task's blocker; change `facts` for a cut; write the cut to the server.

## Done when

- [ ] `bun run check` exits 0
- [ ] `bun test test/cut.test.ts test/cut-view.test.ts` exits 0 and its summary has no `fail`
- [ ] `bun test test/journeys/cut.test.ts` exits 0 with Chrome installed
- [ ] `mise run check` exits 0

## Out of scope

- Saving a cut into the draft: the owner tells the agent, and the agent edits the draft.
