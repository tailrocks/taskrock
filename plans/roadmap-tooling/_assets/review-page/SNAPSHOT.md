# Snapshot of the review page prototype

Taken 2026-12-08 09:27 (+07) from the prototype of the roadmap session, the state after its polish round and the first round-1 fixes. The task `Create the package packages/taskrock-review from the review page prototype` imports this folder as one commit and ports from it.

## What is here

59 files: the browser code (`src/`, 31 modules), the server (`server.ts`, `server/`), the tests (`test/`; in the prototype 70 of 71 pass, and the failing one, in `test/dates.test.ts`, reads the schedule file of the ChainArgos data, which is not here), the scripts (`scripts/build.ts`, `cdp.ts`, `perf.ts`, `schedule-fixture.ts`), the design notes `VISUAL-DESIGN.md` and `UX-REVIEW.md`, `index.html`, `app.css`, `package.json`, `bun.lock` and `tsconfig.json`.

## What is left out, and why

This repository is public. Left out: the hand-written executive words of the ChainArgos plan (`content/chainargos.json`), the executive design and polish notes (`EXEC-DESIGN.md`, `polish/*.md`), `node_modules`, `dist`, every screenshot, the plan data (`review.json`, `review.next.json`, `proposal.json`, `proposal-taskrock.json`, `reviews*.json`), the dataset config `taskrock-review.json`, and the generator scripts `gen-proposal.ts`, `proposal-content.ts`, `shoot-v3.ts`, `shoot-v4.ts`. Tests that read the plan data (`test/plan.test.ts`, parts of `test/server.test.ts`) are here but need that data; the ported tests are rewritten on fixtures. The executive-view rules that the notes held are written into the task `The executive view, generated from the draft`.

## What the prototype already does that the package must keep

Per-issue marks tied to the content hash the page showed (`seen`), the version of the mark the page started from (`base`), 409 with the current version, bulk approve with an `opId` and a one-time Undo token that does not overwrite newer marks, orphan marks, a single-writer lock and quarantine of bad entries, Host and Origin rules, a Content-Security-Policy with `frame-ancestors 'none'`, gzip and ETag, a built bundle with hashed names, Simple and Advanced modes, the executive overview, the plan chart with windowed rows, the map levels, the tour (opt-in), and the journeys of `test/journeys/`. The test titles that carry these are listed in the tasks that port them.
