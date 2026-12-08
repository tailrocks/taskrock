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

- Vocabulary (round 3): a `part` is the `Part` of the task `The domain model, one facts module, the names table and the router`: a wave (one for each milestone when the draft has no wave), addressed by its `id` (`w3`, or `m0`) and holding the issues whose approval part it is, containers included. Where this task says `#/part/<key>`, an ask keyed by an Epic or by a root Initiative, or the Epic of a part, read `#/part/<id>`, an ask keyed by the part `id`, and an `Area` (an Epic of a root Initiative). The Epic-level blocks of the executive view are areas.
- Package root: `packages/taskrock-review/` of `tailrocks/taskrock`. Every relative path below is relative to it and every command runs in it. `taskrock` means the binary of this checkout: run `cargo build --locked -p taskrock` once at the repository root and put `<repository root>/target/debug` first on `PATH`. The tests find the binary through `test/helpers/taskrock.ts`, and the environment variable `TASKROCK_BIN` overrides its path.
- `src/model/cut.ts` (pure): `cut(model: Model, off: ReadonlySet<IssueKey>): CutResult` where `off` holds part keys. `CutResult = { removed: readonly Issue[]; orphanedWaits: readonly { kept: Issue; waitedFor: Issue }[]; model: Model }`. A leaf under an `off` part is removed; a kept leaf that named a removed leaf in `blocked_by` loses that blocker and is listed in `orphanedWaits` (the owner decides whether the cut is real); containers with no leaf left are removed.
- `Route` of the timeline gets the parameter `off` (a comma-separated list of part keys, parsed with zod; an unknown key is the not-found page that names it). The page has one checkbox row for each part, ticked by default; unticking one writes `off` with `replaceState`.
- The cut uses the scheduler's per-task results only and re-plans nothing: no lane is simulated again and there is no second scheduler. The page reads the result of `schedule()` of the timeline task for the full plan (one finish for each task and pace), removes the tasks of the off parts and the tasks that can no longer start (the dependency closure of the removed ones is not removed: a kept task that waited for cut work is listed, not dropped), and shows the deltas that follow from the per-task results: the number of removed tasks and owner tasks, the finish of each release as the latest finish among the kept tasks of that release (`finishes 9 days earlier` is the difference of two numbers that both come from the full plan's results), the kept tasks that waited for cut work (each a link), and the release verdicts. The page says `without re-planning` next to every delta, because freeing a lane can finish later work earlier than this shows, and the page does not claim that. A cut that leaves no task shows `Nothing left`. Words and icons, never colour alone. The live region that announces the result (`#cut-out`) is created once and stays in the page: a change replaces its content and never the node, so a screen reader announces every change. The cut is a view of the timeline page only: it never changes the Overview or any count of `facts`.
- Tests: `test/cut.test.ts` (`the_cut_deltas_come_from_the_full_plans_task_results`: the headline numbers of a cut are computed from the per-task results of one `schedule()` call, which the test counts, and nothing calls `schedule()` again; removed leaves; orphaned waits listed once; a container with no leaf left is gone; cutting nothing returns the same schedule; cutting everything gives `Nothing left`); `test/cut-view.test.ts` (`happy-dom`: the finish line changes; `off` round-trips; an unknown key is not-found); journey `test/journeys/cut.test.ts` (untick a part, the page changes without a request to the server, reload keeps it; a reference to the live region node is still connected after the untick; axe smoke check).

## Steps

1. Write the tests.
2. Write `cut.ts`, the route parameter and the view.
3. Run the Done when commands.
4. List in the pull request each mutation and the test it turned red: keep a removed task's blocker; change `facts` for a cut; write the cut to the server; call `schedule()` on the cut model.

## Done when

- [ ] `bun run check` exits 0
- [ ] `bun test test/cut.test.ts test/cut-view.test.ts` exits 0 and its summary has no `fail`
- [ ] `bun test test/journeys/cut.test.ts` exits 0 with Chrome installed
- [ ] `mise run check` exits 0

## Out of scope

- Saving a cut into the draft: the owner tells the agent, and the agent edits the draft.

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
