+++
key = "T-RV1"
title = "Create the package `packages/taskrock-review` from the review page prototype"
type = "Task"
parent = "E-REVIEW"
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

`tailrocks/taskrock` has a Bun workspace package `packages/taskrock-review` with the layout, the rules and the checks of the package, the review page prototype imported in one commit so that later tasks can port from it, the pure modules of the prototype that do not depend on its old data, and `mise run check` still green for the whole repository.

## Decisions already made

- Package root: `packages/taskrock-review/` of `tailrocks/taskrock`. Every relative path below is relative to it and every command runs in it. `taskrock` means the binary of this checkout: run `cargo build --locked -p taskrock` once at the repository root and put `<repository root>/target/debug` first on `PATH`. The tests find the binary through `test/helpers/taskrock.ts`, and the environment variable `TASKROCK_BIN` overrides its path.
- Owner decisions of 2026-12-08: the review app is a Bun workspace package inside `tailrocks/taskrock` (no separate repository; split later when a second consumer appears); it keeps only the issue page (by draft key) and the milestone list of the GitHub imitation; it drops the Map level 0 and the Proposal page; it keeps the executive view, drawn from the draft.
- The source of the import is the folder `plans/roadmap-tooling/_assets/review-page/` of the branch `plan/roadmap-tooling` of `tailrocks/taskrock` (the files that `SNAPSHOT.md` counts and describes: it says when the snapshot was taken, what it holds and what is left out). Fetch the branch (`git fetch origin plan/roadmap-tooling`) and read the folder with `git archive origin/plan/roadmap-tooling plans/roadmap-tooling/_assets/review-page | tar -x -C <empty temp folder>`. Do not delete the branch: the manager deletes it after this task is merged. The repository is public, so the snapshot holds no plan content of a company: the hand-written executive words and the design notes of the prototype are not in it.
- Scrub and delete before the import (step 2): `plan/roadmap-tooling` is public, and this repository's history is public and permanent (a branch that is deleted is still served by its commit SHA), so the first commit may not carry product names or numbers of a company roadmap. In a temporary folder, not in the repository, run a Bun script of at most 20 lines that (1) deletes what the prototype's own delete-first pass lists (the dead CSS blocks and rules of `app.css`, the dead exports `issueRow`, `issuesApproved`, `orphanIds`, `listedMilestones`, `ReviewsReplyT`, the avatar, `PAGE_SIZE` and pager code, the test-only exports `RECORD_FIELDS` and `planHash`, and the generated data: `review.json`, `review.next.json`, `proposal.json`, `reviews*.json` with their locks, `shots/`, `polish/`), so the package starts without them, and (2) rewrites the plan ids and product words of the snapshot (`01-atlas/A1-1`-style ids, `Atlas`, `Forge`, `Investigations`, `Panoptes`, `ChainArgos`, and the roadmap numbers such as `46 steps, at most 128 tasks at once, 64 for the owner` in tests and in `src/map-content.ts`) to neutral fixture ids and words (`demo/P1-A1`, `Alpha`, `Beta`). The script is not committed: it holds the words it removes.
The pull request has two commits, in this order:
  1. `chore(review): import the review page prototype`: the files of the snapshot after the scrub and the delete, copied into `packages/taskrock-review/`, in the layout of the snapshot (flat `src/`, `server/`, `test/`, `scripts/`, `index.html`, `app.css`). Nothing runs in this commit. Later tasks read the prototype from it.
  2. `feat(review): lay out the package`: everything below.
- Layout after commit 2:
  ```
  package.json  tsconfig.json  AGENTS.md  CLAUDE.md  README.md
  public/index.html  public/app.css
  src/cli.ts  src/shared/  src/server/  src/model/  src/adapters/  src/app/
  test/  test/dom/  test/helpers/  test/journeys/  fixtures/  scripts/  docs/
  ```
  What each source folder may import: `src/shared/` (zod schemas, branded ids, `algorithms.ts`) imports nothing of the package; `src/model/` (pure: facts, names, queue, health, cut, schedule) imports only `src/shared/`; `src/server/` imports `src/shared/` and `src/model/` and never `src/app/`; `src/app/` (views, router and shell) imports `src/shared/` and `src/model/` and never `src/server/`; `src/adapters/` imports `src/shared/` only. `src/app/` is not split into `views/` and `shell/`, because every later task names `src/app/<file>.ts`. `test/imports.test.ts` reads the import specifiers of every file with the TypeScript compiler API and fails on one that breaks these rules, so a model file that imports a view is a red test. Hashing and scheduling stay out of the server: the server serves what `taskrock check --json` printed, and the TypeScript form of the hash is a test oracle (`test/oracle/`, task `One SnapshotSource`).
- Keep and move with `git mv` only the modules that need no data of the old dataset: `index.html` and `app.css` to `public/`; `src/{html,icons,md,hidden,ui,dates,mode,sections}.ts` to `src/app/` (`md.ts` imports `hidden.ts`, so both stay) (`dates.ts` keeps only what `dates.test.ts` checks that does not read `schedule.json`; the rest comes back with the timeline tasks); `scripts/build.ts` and `scripts/cdp.ts` to `scripts/`; `test/journey.ts`, `test/journeys/` and the tests of the kept modules to `test/`; `UX-REVIEW.md` and `VISUAL-DESIGN.md` to `docs/`. Delete (git rm) everything else of the prototype from the tree; it stays in commit 1: `server.ts`, `server/*`, every `src/*.ts` that is not in the list above (the snapshot has more modules than the old one: `ctx`, `gantt`, `issue`, `issues`, `main`, `map`, `app-shell`, `diff`, `cut`, `plan-model` and the rest), `scripts/{perf,schedule-fixture,data-health}.ts` and the tests of the deleted code. Where a kept file imports a deleted one, remove the import and the code that used it; do not leave a stub that pretends. `scripts/perf.ts` is deleted from the tree here and ported by `T-RV17`, where its four budgets run in the package's `e2e` script.
- `packages/taskrock-review/package.json`: `"name": "@tailrocks/taskrock-review"`, `"version": "0.1.0"`, `"private": true`, `"license": "Apache-2.0"`, `"type": "module"`, scripts `"typecheck": "tsc --noEmit"`, `"test": "bun test test/*.test.ts"` (unit tests; never starts Chrome), `"test:dom": "bun test test/dom"` (the tests that need a real DOM, such as the sanitiser), `"e2e": "bun test test/journeys"` (the browser journeys and, once `T-RVE2E` adds it, `test/e2e.test.ts`), `"lint": "bun scripts/line-limits.ts"`, `"build": "bun scripts/build.ts"`, `"check": "bun run typecheck && bun run lint && bun run test && bun run test:dom && bun run e2e"`; dependencies `dompurify` 3.5.1, `marked` 18.4.0 and `zod` 4.6.7; dev dependencies `@types/bun` 1.4.5 and `typescript` 7.0.2 (the versions of the prototype). `tsconfig.json`: keep every compiler option of the prototype; `include` is `["src/**/*.ts", "test/**/*.ts", "scripts/**/*.ts"]`.
- Repository root: `package.json` with `"name": "taskrock-review"`, `"private": true`, `"workspaces": ["packages/*"]`, `"dependencies"` equal to the runtime dependencies of the package (a git install of the repository installs the root dependencies only, so they are repeated here), and `"bin": {"taskrock-review": "packages/taskrock-review/src/cli.ts"}`; `bun.lock` committed; `.gitignore` gets `node_modules/`, `.review/` and `packages/taskrock-review/dist/`; `mise.toml` gets `bun = "1.4.5"` under `[tools]` and `mise.lock` is regenerated with `mise lock`; `renovate.json` needs no change when Renovate already reads `package.json`: say which in the pull request.
- A test `test/workspace.test.ts` fails when the runtime dependencies of the root `package.json` and of the package differ, or when the root `bin` does not point at a file that exists. Proof that the run path works: in a temporary folder, `bun add git+file://<repository root>#<branch>` then `./node_modules/.bin/taskrock-review` prints a line that starts with `usage: taskrock-review` (put this in the Done when; it is the form that `bunx taskrock-review@github:tailrocks/taskrock#<tag>` uses).
- `src/cli.ts` is a stub in this task: `#!/usr/bin/env bun`, it prints `usage: taskrock-review <draft folder> [--port <n>]` to standard error and exits 2 for no argument, and `taskrock-review: not wired yet` with exit 1 otherwise. The next task wires it.
- `scripts/line-limits.ts` fails when a `.ts` file of `src/`, `test/` or `scripts/` has more than 400 lines or a function more than 80 lines (count with the TypeScript compiler API), except the entries of `scripts/line-limits.allow.json`, a list of `{file, max}` that may only shrink: the script fails when an entry is not needed (the file is within the limit) or when `max` is above the current length. Commit 2 has no entry, because only small modules are kept. A task that ports a large prototype file splits it.
- `test/helpers/taskrock.ts`: `export function taskrockBin(): string` returns `process.env["TASKROCK_BIN"]`, else `<repository root>/target/debug/taskrock` when it exists, else `Bun.which("taskrock")`, else throws `taskrock is not built: run cargo build --locked -p taskrock`. `export async function runTaskrock(args: readonly string[], cwd?: string): Promise<{ code: number; stdout: string; stderr: string }>`.
- `AGENTS.md` of the package, with `CLAUDE.md` whose whole text is `@AGENTS.md` and one newline (the repository policy checks it): the task is the contract and its names are binding; strict TypeScript on Bun, no `any`, no `as` cast except `as const`, no non-null `!`; external data (the `check --json` output, the marks file, HTTP bodies, `location.hash`, query parameters) is parsed once at its boundary with zod and the rest of the code uses the parsed types; ids and units are branded types; a file is at most 400 lines and a function at most 80; every navigable state is in the URL hash and parsed in `src/app/router.ts`, and each route has pending, error and not-found states; one state owner for each piece of state, named in the code; cancellation and shutdown are explicit (an `AbortSignal` for every child process and request); each task that adds a route adds a browser journey in `test/journeys/` and an axe smoke check for it; tests are `bun test` files in `test/`, each rule a task names has a test that fails when the rule is removed, and the pull request lists each such mutation; run `bun run check` in the package and `mise run check` at the root before every commit. The root `AGENTS.md` gets a section "The review package" that points at the package `AGENTS.md`, and its line "One crate" is changed to say that the Rust rules apply to `crates/` and the TypeScript rules to `packages/`.
- `README.md` of the package: the name, one paragraph (a local app that reviews a taskrock draft before `taskrock apply`), the line `Status: under construction`, and `bun run check`. Every command that runs the app from a git ref in this package and in the skill pins a full 40-character commit SHA (`bunx taskrock-review@github:tailrocks/taskrock#<full commit sha>`), never a tag or a branch, because a tag can be moved by whoever can push it; `bun.lock` is committed and CI installs with `--frozen-lockfile`.
- Repository policy (`mise run policy`, alint): run it. Where a rule of the Rust profile fails on `package.json`, `bun.lock`, `packages/` or a `.ts` file, add an `except` with a comment that names the rule and the reason, or an `ignore` entry for `packages/**/node_modules/**`; never turn a rule off for `crates/`. List each change in the pull request.
- CI: the generated workflows are not edited here; the next task makes the CI run the package checks.
- Tests: `test/workspace.test.ts` as above; `test/line-limits.test.ts` (a file of 401 lines fails, an allow entry that is not needed fails, a stale `max` fails, a function of 81 lines fails); the tests of the kept modules (`test/dom/md.test.ts`: a body with `<script>` and `<img onerror>` renders with neither; `mode`; `dates` as far as kept); `test/imports.test.ts` (a `src/model` file that imports `src/app`, a `src/server` file that imports `src/app` and a `src/shared` file that imports anything of the package each fail).
- The import is the snapshot that was reviewed, and a box proves it (R5-20): the snapshot's `SNAPSHOT.md` ends with a block `## Counts` of the lines `taken: <date>`, `src modules: <n>` (files under `src/`) and `unit tests: <n>` (lines of `test/` that start with `test(` or `it(`), written by the snapshot refresh task of the roadmap session; the first stale-import box fails when those numbers are not the numbers of the snapshot folder (the old snapshot said 31 modules while the prototype that four rounds reviewed has 47), and the second fails when the `src/` and `test/` file list of the import commit differs from the branch's. The scrub edits text and removes the listed dead exports; it deletes no module and no test file.
- No word of a plan is in the app (R5-21): the glossary and every example text in `src/`, `public/` and `test/` are generic (`Alpha`, `Beta`, `demo/P1-A1`) or read from the draft; the Done-when grep below is the test, because a test file that held the words would carry them into this public repository. `AGENTS.md` of the package says so in one line.
- Done-when boxes of this task print a pass only when the thing exists: each negative `grep` is chained after a `test` that the target is there (`test -f`, a file count), so an empty or absent package fails it (P5-7). A reviewer runs each box against an empty directory and sees it fail.

## Steps

1. Fetch the branch and extract the snapshot into a temporary folder.
2. Scrub and delete (see Decisions), then make commit 1 (the import) and check that `git diff --stat` of it shows only added files under `packages/taskrock-review/` and that `git show HEAD | grep -ciE 'chainargos|atlas|forge|panoptes'` prints `0`.
3. Make commit 2: layout, deletions, `package.json` files, `mise.toml`, `mise.lock`, `AGENTS.md`, `CLAUDE.md`, `README.md`, `scripts/line-limits.ts`, `test/helpers/taskrock.ts`, the stub `cli.ts`.
4. Write the tests and make `bun run check` pass in the package.
5. Run `mise run check` at the root and fix the policy findings as described.
6. Check the import against the snapshot (the two `origin/plan/roadmap-tooling` boxes of the Done when) before the pull request is opened.
7. Run the Done when commands.
8. List in the pull request each mutation and the test it turned red: a 401-line file; a root dependency that differs; a `bin` that points nowhere; a model file that imports a view.

## Done when

- [ ] `git log --grep '^chore(review): import the review page prototype' --format=%s -n 1` prints `chore(review): import the review page prototype`
- [ ] `cd packages/taskrock-review && bun install --frozen-lockfile && bun run check` exits 0
- [ ] `cd packages/taskrock-review && bun src/cli.ts` exits 2
- [ ] `D=$(mktemp -d) && R=$(git rev-parse --show-toplevel) && (cd "$D" && echo '{}' > package.json && bun add "git+file://$R#$(git -C "$R" rev-parse HEAD)" > /dev/null && ./node_modules/.bin/taskrock-review 2>&1 | head -1); rm -rf "$D"` prints a line that starts with `usage: taskrock-review`
- [ ] `test "$(git ls-files packages/taskrock-review | wc -l | tr -d ' ')" -ge 20 && ! git ls-files packages/taskrock-review | grep -E '(^|/)(server\.ts|datasets\.ts|org\.ts|project\.ts|issues\.ts|query\.ts|search\.ts|proposal\.ts)$'` exits 0 with no output
- [ ] `test -f packages/taskrock-review/src/app/md.ts && test -f packages/taskrock-review/public/index.html && ! grep -rniE 'chainargos|panoptes|atlas|forge|W1a|pace you accepted' packages/taskrock-review/src packages/taskrock-review/public packages/taskrock-review/test` exits 0 with no output
- [ ] `test "$(git rev-list --count main..HEAD)" -ge 2 && L=$(git log -p main..HEAD -- packages) && test "$(printf '%s\n' "$L" | wc -l | tr -d ' ')" -gt 1000 && printf '%s\n' "$L" | grep -ciE 'chainargos|atlas|forge|panoptes'` prints `0` (no product name in any commit of the pull request, the import included: history is permanent; the two commits carry more than 1,000 lines, so an empty log does not pass)
- [ ] `test "$(git ls-files packages/taskrock-review | wc -l | tr -d ' ')" -ge 20 && ! git ls-files packages/taskrock-review | grep -E '(review|proposal)(\.next)?\.json$|reviews.*\.json$|(^|/)(shots|polish)/'` exits 0 with no output (no generated data from the prototype)
- [ ] `cd packages/taskrock-review && bun test test/imports.test.ts` exits 0
- [ ] `B=origin/plan/roadmap-tooling; D=plans/roadmap-tooling/_assets/review-page; M=$(git show "$B:$D/SNAPSHOT.md") && N=$(printf '%s\n' "$M" | sed -n 's/^src modules: //p') && T=$(printf '%s\n' "$M" | sed -n 's/^unit tests: //p') && test -n "$N" -a -n "$T" -a -n "$(printf '%s\n' "$M" | sed -n 's/^taken: //p')" && test "$(git ls-tree -r --name-only "$B" -- "$D/src" | wc -l | tr -d ' ')" = "$N" && test "$(git grep -hE '^[[:space:]]*(test|it)\(' "$B" -- "$D/test" | wc -l | tr -d ' ')" = "$T"` exits 0 (the counts in `SNAPSHOT.md` are the counts of the snapshot folder; it fails on a snapshot that has no `## Counts` block)
- [ ] `B=origin/plan/roadmap-tooling; D=plans/roadmap-tooling/_assets/review-page; C=$(git log --grep '^chore(review): import the review page prototype' --format=%H -n 1) && test -n "$C" && test "$(git ls-tree -r --name-only "$C" -- packages/taskrock-review/src | wc -l | tr -d ' ')" -gt 0 && diff <(git ls-tree -r --name-only "$C" -- packages/taskrock-review/src packages/taskrock-review/test | sed 's|^packages/taskrock-review/||' | sort) <(git ls-tree -r --name-only "$B" -- "$D/src" "$D/test" | sed "s|^$D/||" | sort)` exits 0 with no output (bash; the import has the same `src/` and `test/` files as the snapshot, and it fails when there is no import commit)
- [ ] `mise run check` exits 0

## Out of scope

- Serving a draft, marks and any view (the next tasks).
- The CI of the package (the next task).
- Publishing the package to npm.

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
