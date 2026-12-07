+++
key = "T-RV8"
title = "The review list, the progress and the apply command"
type = "Task"
repo = "tailrocks/taskrock-review"
parent = "E-REVIEW"
blocked_by = ["T-RV7"]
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

`#/review` lists the issues of the draft with their mark state, filtered by `?status=`. When every issue is approved at its current hash and the draft has no findings, the page shows the exact `taskrock apply` command to run.

## Decisions already made

- Route: `Route` gets `{ kind: "review"; params: { status: "unmarked" | "approved" | "change" | "question" | "stale" | null } }`, parsed with zod; an unknown `status` value is `notfound` with the message `status must be one of ...`. `hrefs.review(status?)`.
- `src/app/review-page.ts`: `export function reviewPage(ctx: Ctx, marks: MarksFile | null, params): View`. Content: five count chips that link to the filters (with `all`); a list of rows, one for each issue in file order, with the key, the title, the wave chip, the state chip of `markState` (word and icon), and the first 120 characters of the comment; each row links to `#/issue/<key>`; a button `Next to review` that links to the first `unmarked` or `stale` issue (none: the button is replaced by `Nothing left to review`).
- The gate box, at the top: when `state.kind === "ok"` and every issue is `approved`, it shows `Ready to apply` and the command `taskrock apply <folder> --marks <folder>/.review/marks.json --max-create 450` (the folder from `/api/info`), with a `Copy` button. Otherwise it shows `Not ready` and the reasons as counts: `<n> findings`, `<n> not reviewed`, `<n> stale`, `<n> with a change asked`, `<n> with a question`. A word and an icon, never colour alone.
- The map toolbar and the summary of `#/map` link to `#/review`; the progress line of the map shows the same counts.
- Tests, in `test/review-page.test.ts`: the filter keeps only the matching rows; counts sum to the issue count; `Next to review` links to the first unmarked or stale issue; the gate shows the command only when all are approved and there are no findings; one stale mark makes it `Not ready` with `1 stale`; the folder is quoted with single quotes in the command when it holds a space; `parseHash("#/review?status=nope")` is `notfound`.

## Steps

1. Write the tests.
2. Add the route and `review-page.ts`.
3. Link it from the map and the issue page.
4. Style it.
5. Run the Done when commands.
6. List in the pull request each mutation and the test it turned red: show the command with findings; count a stale mark as approved.

## Done when

- [ ] `bun run check` exits 0
- [ ] `bun test test/review-page.test.ts` exits 0 and its summary has no `fail`
- [ ] `( bun src/cli.ts fixtures/draft-roadmap --port 4197 & P=$!; for i in $(seq 50); do curl -sf http://127.0.0.1:4197/api/draft > /dev/null && break; sleep 0.2; done; bun scripts/shoot-map.ts http://127.0.0.1:4197/ "$(mktemp -d)"; S=$?; kill $P; exit $S )` exits 0

## Out of scope

- Running `taskrock apply` from the app. The app only shows the command.
- Keyboard shortcuts other than the tab order.
