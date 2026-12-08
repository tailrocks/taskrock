# Snapshot of the review page prototype

Taken 2026-12-08 19:20 (+07) from the prototype of the roadmap session, the state after review round 5: the lossless renderer and hidden-text check, the digest and the apply gate on the Ready page, the ask-and-reply write path, the applied-result reader, the data-health check and the estimate and routing fields. The task `Create the package packages/taskrock-review from the review page prototype` imports this folder as one commit and ports from it.

## What is here

141 files: the browser code (`src/`, 47 modules), the server (`server.ts`, `server/` with `server/api/`), the tests (`test/`, `test/dom/`, `test/journeys/`, `test/support/`), the scripts (`scripts/build.ts`, `cdp.ts`, `perf.ts`, `schedule-fixture.ts`, `data-health.ts`), the design notes `VISUAL-DESIGN.md` and `UX-REVIEW.md`, `index.html`, `app.css`, `package.json`, `bun.lock` and `tsconfig.json`. `test/data/` holds only the contract vectors (`approval-hash-vectors.json`, `hidden-text-vectors.json`) and `applied.example.json`.

## What is left out, and why

This repository is public. Left out: the hand-written executive words of the company plan (`content/`), the executive design note (`EXEC-DESIGN.md`), `node_modules`, `dist`, every screenshot and log, the plan data (`review.next.json`, `proposal.json`, `proposal-taskrock.json`, `reviews*.json` with their locks, the dataset configs `taskrock-review.json` and `live.config.json`), the copies of that data in `test/data/` and the golden file made from it, the README, and the generator scripts `gen-proposal.ts`, `proposal-content.ts` and `shoot-v4.ts`.

Two edits were made to what is here, by a script that is not kept (it holds the words it removes). The product words of the company plan in the tests and the design note (organisation, plan folder and product names) are rewritten to neutral ones (`demo`, `01-alpha`, `03-beta`, `04-gamma`), and the path to the plan's `_spec/approval-hash-ref.ts` in `test/approval-vectors.test.ts` points at `../../../_spec/`, where it sits in this plan folder. The import task still scrubs and deletes as it says, because a scrub is the rule for a public history. `src/` needed no rewrite.

## Tests here

The tests that read the plan data cannot pass without it. In this folder `bun test test/*.test.ts` runs 540 tests: 336 pass, 204 fail and 4 files fail to load, all because `test/data/review.next.json`, `proposal.json`, `schedule.json`, `taskrock-review.json` or `content/demo.json` is missing. `bun test test/dom` passes 36 of 36. The journeys need a build, a headless Chrome and the data. In the prototype, with its data, every suite is green. The ported tests are rewritten on fixtures.

## What the prototype already does that the package must keep

Per-issue marks tied to the content hash the page showed (`seen`), the version of the mark the page started from (`base`), 409 with the current version, bulk approve with an `opId` and a one-time Undo token that does not overwrite newer marks, orphan marks, a single-writer lock and quarantine of bad entries, Host and Origin rules, a Content-Security-Policy with `frame-ancestors 'none'`, gzip and ETag, a built bundle with hashed names, Simple and Advanced modes, the executive overview, the plan chart with windowed rows, the map levels, the tour (opt-in), a renderer that shows every cell, link and code line the builder agent reads and flags hidden text, the plan digest, asks with replies, the apply-result reader, the cut view and the data-health check. The test titles that carry these are listed in the tasks that port them.

## Counts

taken: 2026-12-08
src modules: 47
unit tests: 585
