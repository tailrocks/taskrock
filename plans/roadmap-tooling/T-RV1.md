+++
key = "T-RV1"
title = "Cut the imported page to the MVP layout and add the repository rules"
type = "Task"
repo = "tailrocks/taskrock-review"
parent = "E-REVIEW"
blocked_by = ["O-REPO"]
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

The repository has the layout of the package, the views that imitate GitHub's list pages and the ChainArgos data plumbing are gone, `AGENTS.md` states the rules, and `bun run check` (typecheck and tests) passes.

## Decisions already made

- Target layout (later tasks add files and keep these places):
  ```
  package.json  tsconfig.json  AGENTS.md  CLAUDE.md  README.md  mise.toml
  public/index.html  public/app.css
  src/cli.ts  src/server/  src/shared/  src/app/
  test/  scripts/
  ```
- Move with `git mv`: `index.html` and `app.css` to `public/`; every file of `src/` to `src/app/`; `scripts/shoot-map.ts` stays in `scripts/` (its use is rewritten later).
- Delete, with `git rm`: `server.ts`, `datasets.ts` (they hold the ChainArgos paths and the old store; the server is rewritten in the next tasks), and `src/app/org.ts`, `project.ts`, `issues.ts`, `query.ts`, `search.ts`. Where a kept file (`main.ts`, `router.ts`, `chrome.ts`, `ui.ts`, `issue.ts`, `review.ts`) refers to a deleted file, remove the reference, the route and the code that used it. Do not copy code from a deleted file into a kept one. Keep `proposal.ts`, `map*.ts`, `model.ts`, `schema.ts`, `review*.ts`, `reviews.ts`, `tour.ts`: later tasks replace them.
- `package.json`: `"name": "@tailrocks/taskrock-review"`, `"version": "0.1.0"`, `"private": false`, `"license": "Apache-2.0"`, `"type": "module"`, `"bin": {"taskrock-review": "src/cli.ts"}`, scripts `"typecheck": "tsc --noEmit"`, `"test": "bun test"`, `"check": "bun run typecheck && bun run test"`. Keep the dependencies and `bun.lock` as they are.
- `tsconfig.json`: keep every compiler option; `include` becomes `["src/**/*.ts", "test/**/*.ts", "scripts/**/*.ts"]`.
- `AGENTS.md` (and `CLAUDE.md` with the one line `See AGENTS.md.`) holds these rules, in the style of the `AGENTS.md` of `tailrocks/taskrock`: the task is the contract and its names are binding; strict TypeScript on Bun, no `any`, no `as` cast except `as const`, no non-null `!`; external data (the `check --json` output, the marks file, HTTP bodies, `location.hash`) is parsed once at its boundary with zod, and the rest of the code uses the parsed types; a file is at most 400 lines and a function at most 80; every navigable state is in the URL hash and parsed in `src/app/router.ts`, and each route has pending, error and not-found states; tests are `bun test` files in `test/`, each rule a task names has a test that fails when the rule is removed, and the pull request lists each such mutation; run `bun run check` before every commit; branch `feat/issue-<number>`, Conventional Commits, `git commit -s`, one task one pull request whose body has `Why`, `What`, `Proof`, `Done when` and `Closes #<number>`; do not merge.
- `README.md`: the name, one paragraph (a local app that reviews a taskrock draft before `taskrock apply`), the line `Status: under construction`, and `bun run check`.
- `mise.toml`: `[tools]` with `bun = "1.4.5"`.
- Test: `test/router.test.ts` imports `parseHash` from `src/app/router.ts` and asserts that `""` and `"#/map"` parse to the map route, `"#/review?status=change"` to the review route with the parameter, and `"#/nonsense/x/y/z/w"` to `notfound`. If `parseHash` no longer returns those after the deletions, keep these three cases that it does return and name the others in the pull request.

## Steps

1. `git mv` the files, then `git rm` the deleted ones.
2. Fix the imports and remove the dead routes until `bunx tsc --noEmit` passes.
3. Edit `package.json`, `tsconfig.json` and `mise.toml`.
4. Write `AGENTS.md`, `CLAUDE.md` and `README.md`.
5. Write `test/router.test.ts`.
6. Run the Done when commands.

## Done when

- [ ] `bun install --frozen-lockfile && bun run check` exits 0
- [ ] `git ls-files | grep -E '^(server|datasets)\.ts$|src/app/(org|project|issues|query|search)\.ts$'` exits 1 with no output
- [ ] `git ls-files public src/app | grep -c .` prints a number above 15, and `git ls-files src | grep -v '^src/app/'` exits 1 with no output
- [ ] `test "$(jq -r .name package.json)" = "@tailrocks/taskrock-review" && test "$(jq -r '.bin["taskrock-review"]' package.json)" = "src/cli.ts"` exits 0
- [ ] `grep -rn "private/tmp" src scripts test package.json` exits 1 with no output

## Out of scope

- Writing `src/cli.ts` and the server (the next tasks).
- Changing the map, the issue page or the model.
- The CI workflow.
