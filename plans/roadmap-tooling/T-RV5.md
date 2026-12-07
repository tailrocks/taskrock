+++
key = "T-RV5"
title = "The issue page with mark controls"
type = "Task"
repo = "tailrocks/taskrock-review"
parent = "E-REVIEW"
blocked_by = ["T-RV4"]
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

`#/issue/<key>` shows one issue: its sections as safe HTML, what blocks it and what it unblocks, its routing, and controls to approve it, ask for a change or ask a question. A mark made before the issue changed shows as stale.

## Decisions already made

- Route: `Route` gets `{ kind: "issue"; key: string }`; `hrefs.issue(key)` is `#/issue/<percent-encoded key>`. A key that is not in the model renders the not-found page with `no issue <key> in this draft` and the closest key by edit distance, when one is at most 2 edits away.
- `src/app/marks-client.ts`: `export class MarksClient { constructor(fetchFn?: typeof fetch); load(): Promise<MarksFile>; put(key: string, status: Status, comment: string): Promise<Mark>; remove(key: string): Promise<void>; readonly saveState: "idle" | "queued" | "saving" | "saved" | "failed" }`. It sends one request at a time (a queue) and keeps the last mark for each key. It parses every answer with the `Mark` schema of `src/shared/marks-schema.ts`.
- `src/app/issue-page.ts`: `export function issuePage(ctx: Ctx, marks: MarksFile | null, key: string): View`. Content, in this order:
  - a breadcrumb of the parents up to the Initiative, each a link;
  - the title, the key, and chips for the type, the repository, the milestone with its wave, the size, and the builder and reviewer agents;
  - the state chip from `markState`, with a word and an icon as well as a colour: `Not reviewed`, `Approved`, `Change asked`, `Question asked` and `Stale: the issue changed after your mark`;
  - each section as `<h2>` and the body rendered by `renderMarkdown` of `md.ts` (`marked`, then `DOMPurify`, as before);
  - `Blocked by` and `Unblocks` lists of links;
  - the routing as a small table;
  - the three buttons and a comment box for the mark, and a status line from `saveState`.
- A finding of `#/findings` that has a key now links to its issue.
- `src/app/md.ts`: a link in a rendered body opens in the same tab only when it starts with `#/`; any other link gets `target="_blank"` and `rel="noopener noreferrer"`.
- Tests, in `test/issue-page.test.ts`, with `happy-dom` for the DOM: the sections are in the order of the issue; a body with `<script>alert(1)</script>` and `<img src=x onerror=alert(1)>` renders with neither; an external link has `rel="noopener noreferrer"`; a mark with the current hash shows `Approved`; the same mark after the hash changed shows `Stale`; `Blocked by` and `Unblocks` hold the right keys on `fixtures/draft-good.check.json`; an unknown key gives the not-found page with a suggestion for `T1`. In `test/marks-client.test.ts`, with a real `startServer` on port 0: `put` then `load` returns the mark; two `put` calls made at once are sent one after the other; a failed request sets `saveState` to `failed`.

## Steps

1. Write the tests.
2. Add the route and `marks-client.ts`.
3. Write `issue-page.ts` and wire it in `main.ts`.
4. Style it in `public/app.css` (reuse the classes that exist).
5. Run the Done when commands.
6. List in the pull request each mutation and the test it turned red: skip the stale check; drop `rel`; skip the sanitizer.

## Done when

- [ ] `bun run check` exits 0
- [ ] `bun test test/issue-page.test.ts test/marks-client.test.ts` exits 0 and its summary has no `fail`
- [ ] `( bun src/cli.ts fixtures/draft-good --port 4194 & P=$!; for i in $(seq 50); do curl -sf http://127.0.0.1:4194/api/draft > /dev/null && break; sleep 0.2; done; curl -s -X PUT -H 'content-type: application/json' -d '{"status":"change","comment":"split it"}' http://127.0.0.1:4194/api/marks/T01 > /dev/null; curl -s http://127.0.0.1:4194/api/marks | jq -e '.marks.T01.comment == "split it"'; S=$?; kill $P; exit $S )` exits 0

## Out of scope

- The map and the review list.
- Editing the issue text: the app never writes the draft.
