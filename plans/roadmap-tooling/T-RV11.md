+++
key = "T-RV11"
title = "The review page: one progress model, parts with named scope, and a readiness panel"
type = "Task"
parent = "E-REVIEW"
blocked_by = ["T-RV6", "T-RV7"]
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

`#/review` lists the parts of the draft with their derived review state, lets the owner approve a part or the plan with the scope named on the button, and shows a readiness panel that says whether `taskrock apply` can pass its gate and what it will write. Every count is derived from the per-issue marks; no part or group state is stored.

## Decisions already made

- Vocabulary (round 3): a `part` is the `Part` of the task `The domain model, one facts module, the names table and the router`: a wave (one for each milestone when the draft has no wave), addressed by its `id` (`w3`, or `m0`) and holding the issues whose approval part it is, containers included. Where this task says `#/part/<key>`, an ask keyed by an Epic or by a root Initiative, or the Epic of a part, read `#/part/<id>`, an ask keyed by the part `id`, and an `Area` (an Epic of a root Initiative). The Epic-level blocks of the executive view are areas.
- Package root: `packages/taskrock-review/` of `tailrocks/taskrock`. Every relative path below is relative to it and every command runs in it. `taskrock` means the binary of this checkout: run `cargo build --locked -p taskrock` once at the repository root and put `<repository root>/target/debug` first on `PATH`. The tests find the binary through `test/helpers/taskrock.ts`, and the environment variable `TASKROCK_BIN` overrides its path.
- The prototype is the commit with the subject `chore(review): import the review page prototype` (find it with `git log --grep '^chore(review): import the review page prototype' --format=%H main`). It holds the review page of the roadmap session in the layout of its snapshot: flat `src/`, `server/`, `test/` and `scripts/`. Read a file with `git show <that commit>:packages/taskrock-review/<path>`. A task ports from it: copy a file, adapt it to the types of this package and split it when it is over 400 lines. A behavior that a test of the prototype checks must still be checked by a test of this package; the task names those tests.
- Port the review page of the prototype (`src/review.ts`, 152 lines) and its tests onto the model. The prototype's group and part marks do not exist: a part's state is derived (`facts`), and a part-level `change` or `question` is an ask (`asks` of the marks file), not a hashed mark.
- Derived state of a part, one only: `asked` (an open ask, shown first and never together with `approved`), `approved` (the part and everything under it approved at the current hash, no open ask; a part with an open ask counts as not approved in the ring, the percentage and every total of the app, one rule in `facts`, and closing the ask restores the count because the marks stay stored), `partly` (some approved), `stale` (some mark out of date), `unmarked`. Counts: `<approved> of <issues> issues approved, <partsApproved> of <parts> parts approved` in both modes. Simple mode shows parts; Advanced adds one row for each issue (the same counts and names).
- Route: `Route` gets `{ kind: "review"; params: { status: "unmarked" | "approved" | "change" | "question" | "stale" | null; part: IssueKey | null } }`, parsed with zod; an unknown value is the not-found page with the message `status must be one of ...`.
- Rows: one for each part with its title, the derived state chip (word and icon), the counts, `n out of date` with a link to the first, the first line of any ask comment, inline verdict buttons (Approve, Ask for change, Ask a question) with the comment in the drawer, and a `Next part` link after a verdict. `Approve <part title>: <n> issues` writes one mark for each issue under the part, containers included, through the bulk call of `T-RV6`.
- Readiness panel at the top: the plan settings (`plan.hash`) approved, with the button `Approve the plan settings` (this is the plan mark; it lists the repository, the project and the milestones, and `story.md` when there is one); every issue approved at its current hash; 0 stale; 0 asks open; the draft has no error finding and is `complete`; the apply summary from `plan.summary` (owners, repositories, issue counts, projects). When all hold it says `Ready to apply` and shows the command `taskrock apply <folder> --marks <folder>/.review/marks.json --max-create <n> --allow-owner <owner>...` (`--allow-owner` for every owner of `plan.summary`, the plan owner included, because a real run has no default; `<n>` = the number of writes the plan needs up to 450, computed from `plan.summary`, not typed; `--journal <folder>/.review/apply.jsonl` and `--result <folder>/.review/applied.json`) and a `Copy` button, with the first 8 characters of `plan.digest`, the number of approvals made in this app and when the last was made, and the sentence that edits to issues that already exist are not applied; the folder is quoted with single quotes when it has a space. Otherwise it says `Not ready` and lists the reasons as counts, each a link to the first example; a failing `taskrock check` error of the draft is a reason (`<n> plan checks fail`, and Advanced names each rule and its count), so `Ready to apply` is never shown beside a failing check, and a warning is shown but does not block. Below `Ready to apply` one line says what to do next: ask the agent to run `taskrock apply` and compare the plan digest that it prints with the first 8 characters shown here. A section `Needs another look (<n>)` above the part rows lists the issues that are out of date or that a part approval skipped, with the first changed line of each and a link; it is absent when there are none, and the banner of `T-RV6` links to it (`#/review?status=stale`). A word and an icon, never colour alone. The signed receipt button of its own task mounts here. The panel never says the gate protects against an agent: it says what is approved and what is not (a mistake guard).
- Remove the contradictions of the prototype: a part cannot show `Question asked` and `Approved` together; after an `Ask for change` the other approvals under it stay but the part reads `asked`; the toast says what changed or `Nothing changed`; the Map and the Overview read this same state.
- Tests: `test/review-page.test.ts` (a failing plan check with every issue approved shows `Not ready` with a plan-check reason and never `Ready to apply`; approving all issues and asking a change on one part gives less than 100 percent and the text of the count follows (`729 of 859`, not `859 of 859`); the `Needs another look` section lists each out-of-date issue with a diff line and is absent with none; the filter keeps only the matching rows; counts sum to the issue count; `Next part` links to the first part that needs a verdict; the command shows only when ready; one stale mark makes it `Not ready` with `1 stale`; an open ask makes a part `asked` and the plan not ready; the plan mark going stale when `plan.toml` changes; the apply summary lines; the folder with a space is quoted; `parseHash("#/review?status=nope")` is the not-found page; the same numbers as the Overview); journey `test/journeys/review.test.ts` (approve a part, see the count change, Undo, ask a question, reload; no console error; no sideways scroll at 400 px; axe smoke check).

## Steps

1. Write the tests; port the review page tests.
2. Write the derived state in `src/model/part-state.ts`, the page in `src/app/review-page.ts` and the readiness panel in `src/app/readiness.ts`.
3. Run the Done when commands.
4. List in the pull request each mutation and the test it turned red: count a stale mark as approved; show the command with findings; store a part state; let an ask and `approved` show together.

## Done when

- [ ] `bun run check` exits 0
- [ ] `bun test test/review-page.test.ts test/part-state.test.ts` exits 0 and its summary has no `fail`
- [ ] `bun test test/journeys/review.test.ts` exits 0 with Chrome installed
- [ ] `mise run check` exits 0

## Out of scope

- The signed receipt, the diff of changed issues, the agent's reply, the export and the apply progress (their own tasks).
- Running `taskrock apply` from the app: it only shows the command.
