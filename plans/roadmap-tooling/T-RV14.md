+++
key = "T-RV14"
title = "The decision queue: your answers sorted by what each unblocks"
type = "Task"
parent = "E-REVIEW"
blocked_by = ["T-RV8"]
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

`#/queue` lists the owner tasks (the answers and approvals only the owner can give) sorted by how many tasks each unblocks, with the first consequence of waiting, and the same list is the "What we need from you" block of the Overview. The owner sees `16 answers unblock 262 tasks` and works the list from the top.

## Decisions already made

- Vocabulary (round 3): a `part` is the `Part` of the task `The domain model, one facts module, the names table and the router`: a wave (one for each milestone when the draft has no wave), addressed by its `id` (`w3`, or `m0`) and holding the issues whose approval part it is, containers included. Where this task says `#/part/<key>`, an ask keyed by an Epic or by a root Initiative, or the Epic of a part, read `#/part/<id>`, an ask keyed by the part `id`, and an `Area` (an Epic of a root Initiative). The Epic-level blocks of the executive view are areas.
- Package root: `packages/taskrock-review/` of `tailrocks/taskrock`. Every relative path below is relative to it and every command runs in it. `taskrock` means the binary of this checkout: run `cargo build --locked -p taskrock` once at the repository root and put `<repository root>/target/debug` first on `PATH`. The tests find the binary through `test/helpers/taskrock.ts`, and the environment variable `TASKROCK_BIN` overrides its path.
- The function `decisionQueue(model)` already exists (`T-RV5`); this task is its page. `Route` gets `{ kind: "queue" }`.
- A row: the owner task's title and link, `unblocks <n> tasks in <p> parts`, the part names, whether a blocker of its own is still open (`waits for <title>`), and the `Question` section of its issue (an owner task has a `## Question` and a `## Recommended answer`) as its first lines, so the owner can answer from the list. The heading counts the answers and the tasks they unblock.
- Owner tasks that block nothing are listed last under `Nothing waits on these`.
- The Overview's block and this page read the same function and show the same numbers; a test requires it.
- Tests: `test/queue-page.test.ts` (order, the heading, the last group, the `waits for` note, the same numbers as the Overview); journey `test/journeys/queue.test.ts` (open from the Overview link, follow a row to its issue page and back; axe smoke check; no sideways scroll at 400 px).

## Steps

1. Write the tests.
2. Write the route and the page; make the Overview link to it.
3. Run the Done when commands.
4. List in the pull request each mutation and the test it turned red: sort by key; count a leaf twice; hide the group of owner tasks that block nothing.

## Done when

- [ ] `bun run check` exits 0
- [ ] `bun test test/queue-page.test.ts` exits 0 and its summary has no `fail`
- [ ] `bun test test/journeys/queue.test.ts` exits 0 with Chrome installed
- [ ] `mise run check` exits 0

## Out of scope

- Answering from the app: an answer is a decision recorded by the agent in the draft.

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
