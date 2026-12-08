+++
key = "E-REVIEW"
title = "The review app: executive view, marks, the loop with the owner and the signed receipt"
type = "Epic"
parent = "INIT"
milestone = "v0.7.0"
+++
## Outcome

- The package `packages/taskrock-review` of `tailrocks/taskrock` is a Bun workspace package with its checks in the CI of the repository, seeded from the review page prototype without losing a behavior that the prototype tests.
- The app reads `taskrock check <draft> --json` through one `SnapshotSource`, binds `127.0.0.1` only, and stores one mark for each issue in `<draft>/.review/marks.json`, tied to the hash the browser saw.
- It shows the executive view generated from the draft, the issue page by draft key, the milestone list, the plan chart, the dependency map of a milestone and of an epic, the review page with a readiness panel, the decision queue, the plan health strip, what changed since approval, the agent's reply under a question, the export of change requests, and apply progress.
- Its last step, `Confirm and create`, writes a receipt signed with a 1Password key that needs the owner's biometric, and `apply --marks` verifies it. The receipt is a mistake guard; the credential task (`Create the apply credential`) is the control.

## Decisions already made

- Owner decisions of 2026-12-08: the app lives inside `tailrocks/taskrock` as a Bun workspace package (split later when a second consumer appears); it keeps only the issue page and the milestone list of the GitHub imitation; it drops the Map level 0 and the Proposal page and keeps the levels 1 and 2; it keeps Simple and Advanced (Advanced only adds detail); the executive view is generated from the draft; all review features are in version 1; the gate is advisory for dry runs and this plan, and the first ChainArgos apply is gated by the credential (the owner's biometric through `op run`) with a signed receipt as a second layer and a mistake guard.
- Runtime: Bun and strict TypeScript. The server binds `127.0.0.1` only and calls no GitHub API. Dependencies: `marked`, `dompurify` and `zod`, as in the prototype.
- The prototype is imported by the first task as one commit and ported by the later ones; a behavior that a test of the prototype checks is checked by a test of the package.
- Train B (the review loop). The first task needs nothing and runs at once; the next ones need `check --json`, then the marks gate. The tasks that are independent of each other run in parallel; the rules of the package (`AGENTS.md`) say who owns each piece of state.
- Run: `bunx taskrock-review@github:tailrocks/taskrock#<tag> <draft folder>`, or `bun packages/taskrock-review/src/cli.ts <draft folder>` from a clone. An npm package is not part of this plan.
- Marks file: `<draft>/.review/marks.json`, schema 1, committed on the planning branch as the approval record.

## Not yet specified

None.

## Out of scope

- Importing, editing or creating issues from the app.
- The schema explorers and the lineage views (the epic "Plan preview: schema explorers").

## Done when

- [ ] `gh api repos/tailrocks/taskrock/issues/<number of this issue>/sub_issues --paginate --jq '[.[] | select(.state == "open")] | length'` prints `0`
- [ ] `cd packages/taskrock-review && bun install --frozen-lockfile && bun run check` exits 0
