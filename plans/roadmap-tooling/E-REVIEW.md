+++
key = "E-REVIEW"
title = "The taskrock-review package: map, issue page and marks"
type = "Epic"
parent = "INIT"
milestone = "v0.7.0"
+++
## Outcome

- The repository `tailrocks/taskrock-review` exists, is in the project, and has CI and a protected `main`.
- The package reads `taskrock check <draft> --json`, serves a local review app, and stores marks tied to the content hash of each issue.
- The app has the map, the issue page and the marks list, each with pending, error and not-found states.
- The package has an end-to-end test against the released `taskrock` that proves `apply --marks` accepts the marks that the app wrote.

## Decisions already made

- Owner decisions of 2026-12-08: the review app is a separate local package, `tailrocks/taskrock-review`; marks are tied to a content hash; the package reads `check --json` and parses no front matter.
- Runtime: Bun and strict TypeScript. The server binds `127.0.0.1` only and calls no GitHub API. Dependencies: `marked`, `dompurify` and `zod`, as in the page that the review session built.
- Start: the repository gets one first commit that imports the review page of the roadmap session. The first task cuts it to the MVP; the map is rewritten for the new data.
- Run: `bunx github:tailrocks/taskrock-review <draft folder>` (tested with Bun 1.4.5 on a public repository). An npm package is not part of this plan.
- Marks file: `<draft>/.review/marks.json`, schema 1, as `taskrock apply --marks` reads it. One writer, atomic rename.
- All tasks of this epic touch the same files (`package.json`, `bun.lock`, `src/app/main.ts`), so they run one after another.

## Not yet specified

None.

## Out of scope

- Importing, editing or creating issues from the app.
- The preview views (the epic "Plan preview: timelines, schema and API explorers").

## Done when

- [ ] `gh api repos/tailrocks/taskrock/issues/<number of this issue>/sub_issues --paginate --jq '[.[] | select(.state == "open")] | length'` prints `0`
- [ ] `D=$(mktemp -d) && git clone --quiet https://github.com/tailrocks/taskrock-review "$D/r" && (cd "$D/r" && bun install --frozen-lockfile && bun run check); S=$?; rm -rf "$D"; exit $S` exits 0
