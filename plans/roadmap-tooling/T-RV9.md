+++
key = "T-RV9"
title = "Document the package and prove it against the released tool end to end"
type = "Task"
repo = "tailrocks/taskrock-review"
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

`README.md` explains how to run and use the package, and a test proves the whole loop with the real `taskrock`: approve every issue through the API, `apply --marks` lets the draft through its gate, then an edit of one issue makes its mark stale and the gate refuses.

## Decisions already made

- `README.md` sections: what it is; install and run (`bunx github:tailrocks/taskrock-review <draft folder>`, which needs Bun and `taskrock` 0.7.0 or newer on `PATH`; the page is `http://127.0.0.1:4173/`); the views (map, issue page, review list); the marks (`<draft>/.review/marks.json`, tied to the hash of each issue, a stale mark after an edit); the loop with `taskrock-plan` (write the draft, review, read the marks, edit, apply with `--marks`); safety (binds `127.0.0.1`, checks `Host` and `Origin`, calls no GitHub API); development (`bun run check`, `scripts/shoot-map.ts`).
- Test `test/e2e.test.ts`: it needs `taskrock` on `PATH` (CI has it from the `contract` job; locally the test fails with `taskrock is not on PATH` and does not skip). Steps: copy `fixtures/draft-good` to a temp folder; start `startServer` on port 0 with a real `DraftSource`; `PUT` an `approved` mark for every key; run `taskrock apply <folder> --dry-run --marks <folder>/.review/marks.json` and assert that the output has no line that starts with `unmarked`, `stale` or `not approved` (the dry run then stops at GitHub access or prints would-create lines; either way not at the gate); edit the body of `T01.md` in the folder; wait until `GET /api/draft` has a new `version`; assert the mark of `T01` is `stale` by `markState`, and that the same `taskrock apply` command now exits 3 and prints `stale T01 T01.md`.
- `package.json` gets `"files": ["src", "public", "README.md", "LICENSE"]`.
- Tag: none. The package is run from the default branch.

## Steps

1. Write `test/e2e.test.ts`.
2. Write `README.md`.
3. Add `files` to `package.json`.
4. Run the Done when commands.

## Done when

- [ ] `bun test test/e2e.test.ts` exits 0 with `taskrock` 0.7.0 on `PATH`
- [ ] `bun run check` exits 0
- [ ] `grep -c 'bunx github:tailrocks/taskrock-review' README.md` prints `1` or more
- [ ] `cd "$(mktemp -d)" && bunx github:tailrocks/taskrock-review#feat/issue-<number of this issue> 2>&1 | head -3` prints a line that starts with `usage: taskrock-review` (it proves the `bunx` path from a folder with nothing installed)

## Out of scope

- Publishing to npm.
- New views.
