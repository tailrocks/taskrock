+++
key = "T-RVE2E"
title = "Document the review app and prove the whole loop with the real binary"
type = "Task"
parent = "E-REVIEW"
blocked_by = ["T-RV17", "T-RV12", "T-RV13", "T-RV14", "T-RV15", "T-RV16"]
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

`README.md` of the package explains how to run and use the app, and one test proves the loop with the real `taskrock`: approve every issue through the API, `apply --dry-run --marks` lets the draft through its gate, one edit makes a mark stale and the gate refuses, an approval at a hash the browser did not see is refused, and a forged marks file is exactly as strong as the docs say.

## Decisions already made

- Package root: `packages/taskrock-review/` of `tailrocks/taskrock`. Every relative path below is relative to it and every command runs in it. `taskrock` means the binary of this checkout: run `cargo build --locked -p taskrock` once at the repository root and put `<repository root>/target/debug` first on `PATH`. The tests find the binary through `test/helpers/taskrock.ts`, and the environment variable `TASKROCK_BIN` overrides its path.
- `README.md` sections: what it is; run (`bunx taskrock-review@github:tailrocks/taskrock#<full commit sha> <draft folder>`: always a 40-character commit, never a tag or a branch (the first review of a roadmap does not wait for a release, and a tag can be moved); which needs Bun and `taskrock` of the same tag on `PATH`; from a clone: `bun packages/taskrock-review/src/cli.ts <draft folder>`; the page is `http://127.0.0.1:4173/`); the views (Overview, part pages, Plan, Map, issue page, milestones, review, queue, applied); the marks (one for each issue, tied to the hash that the browser saw, committed on the planning branch as the approval record; asks; the seen text); the loop with the skill `taskrock-plan` (write the draft, review, read the marks, edit, answer in `replies.json`, apply with `--marks`, `--journal`, `--result`, `--max-create`); the receipt (what it protects and what it does not); safety (binds `127.0.0.1`, Host and Origin rules, headers, sanitiser, calls no GitHub API); development (`bun run check`, `TASKROCK_BIN`, the `CHROME` variable, `scripts/shoot-map.ts`).
- `test/e2e.test.ts` (the binary comes from `taskrockBin()`): copy `coreFixture("draft-good")` (the core's own fixture, read by path) to a temp folder; start the server; for every key `PUT` an `approved` mark with the `seen` hash read from `/api/snapshot`, and approve the plan settings; run `taskrock apply <folder> --dry-run --marks <folder>/.review/marks.json` and assert it prints no line that starts with `unmarked`, `stale` or `not approved` (the dry run then stops at GitHub access or lists would-create lines, never at the gate); edit the body of `T01.md`; wait until `/api/snapshot` has a new version; assert the mark of `T01` is out of date through the API, and that the same `apply` command now exits 3 and prints `stale T01 T01.md`; a `PUT` with the old `seen` is 409; change the `repo` default of `plan.toml` and assert the plan approval is stale and `apply` exits 3 with the plan message; write a marks file by hand with the right hashes (no server) and assert `apply --dry-run` accepts it, with the test titled `the gate is a workflow guard: a hand-written marks file passes a dry run` (this is the documented advisory behavior; the receipt is the control).
- The apply gate of the first real run (round 4, B4-01 and B4-02): this task blocks the release tasks and the skill, so these checks run at the release commit and nothing applies a real plan before they pass. `test/journeys/security.test.ts` holds the test `an injected control in plan text, in an agent reply and in live DOM does nothing` (`T-RV3`): a real click on a control injected three ways leaves the review store file byte-identical. `test/hidden-vectors.test.ts` (`T-RV7`) runs every row of `test/data/hidden-text-vectors.json`. `test/vectors-equal.test.ts` asserts that `test/data/hidden-text-vectors.json` and `crates/taskrock/tests/data/hidden-text-vectors.json` are byte-identical (the review app and `taskrock check` read one contract), and the same for `approval-hash-vectors.json`. A failure of any of the three blocks the release.
- `package.json` of the package gets `"files": ["src", "public", "README.md", "ARCHITECTURE.md"]`, and its `e2e` script becomes `bun test test/journeys test/e2e.test.ts` (the scripts are `test` for the unit tests, `test:dom` for the tests that need a DOM, `e2e` for the journeys and this test, `check` for the three; none overlaps another).
- `ARCHITECTURE.md` of the package, a map of the code and not its history (at most 80 lines): one line for each of `src/shared`, `src/model`, `src/server`, `src/adapters`, `src/app`, the one rule of import direction of the layout (`test/imports.test.ts` enforces it), where the hash comes from (`taskrock check --json`; the TypeScript form is the test oracle `test/oracle/approval-hash.ts`), the glossary (`src/model/names.ts`: `Initiative`, `Epic`, `Task`, and `Part` = wave; user-facing words only in `words`) and where each test script looks. A test, `test/architecture.test.ts`, fails when a folder under `src/` is missing from the file or the file names a folder that does not exist.
- The branch `plan/roadmap-tooling` is no longer read by any task after the first one of this epic, the task `Publish the approval hash contract` and the task `apply --result` (they read `_assets` and `_spec`); the Done when of the initiative checks that it is gone.

## Steps

1. Write `test/e2e.test.ts`.
2. Write the README.
3. Run the Done when commands.
4. List in the pull request each mutation and the test it turned red: skip the plan approval; accept an old `seen`; exit 0 on a stale mark; change one row of one copy of the hidden-text vectors; let a click inside `.markdown` reach a control.

## Done when

- [ ] `bun test test/e2e.test.ts` exits 0
- [ ] `bun run check` exits 0
- [ ] `bun test test/hidden-vectors.test.ts test/vectors-equal.test.ts` exits 0 and its summary has no `fail`
- [ ] `bun test test/journeys/security.test.ts --test-name-pattern 'an injected control in plan text, in an agent reply and in live DOM does nothing'` exits 0 with Chrome installed
- [ ] `grep -c 'bunx taskrock-review@github:tailrocks/taskrock' README.md` prints `1` or more, and `grep -c 'taskrock#<tag>\|taskrock#v[0-9]' README.md` prints `0` (the README pins a commit)
- [ ] `bun test test/architecture.test.ts test/imports.test.ts` exits 0 and its summary has no `fail`, and `jq -e '.scripts | has("test") and has("test:dom") and has("e2e") and has("check")' package.json` exits 0
- [ ] `mise run check` exits 0

## Out of scope

- Publishing to npm.
- New views.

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
