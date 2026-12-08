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
- Its last step, `Confirm and create`, writes a receipt signed with a 1Password key, and `apply --marks` verifies it. The receipt is a mistake guard. The control is the workflow gate: the first ChainArgos apply runs only as the workflow `taskrock-apply` of the gate repository `ChainArgos/taskrock-gate` in the Environment of the same name (`main` only), and the owner's approval of that deployment on GitHub is the human act (tasks `Create the apply credential` and `The apply workflow`).

## Decisions already made

- Owner decisions of 2026-12-08: the app lives inside `tailrocks/taskrock` as a Bun workspace package (split later when a second consumer appears); it keeps only the issue page and the milestone list of the GitHub imitation; it drops the Map level 0 and the Proposal page and keeps the levels 1 and 2; it keeps Simple and Advanced (Advanced only adds detail); the executive view is generated from the draft; all review features are in version 1; the gate is advisory for dry runs and this plan, and the first ChainArgos apply is gated by the workflow (the owner approves the deployment on GitHub; the credential exists only inside the run) with a signed receipt as a second layer and a mistake guard. Threat model: a same-user agent is stopped by none of the review server, the marks or the receipt; only the workflow gate stops it.
- Runtime: Bun and strict TypeScript. The server binds `127.0.0.1` only and calls no GitHub API. Dependencies: `marked`, `dompurify` and `zod`, as in the prototype.
- The prototype is imported by the first task as one commit and ported by the later ones; a behavior that a test of the prototype checks is checked by a test of the package.
- Train B (the review loop). The first task needs nothing and runs at once; the next ones need `check --json`, then the marks gate. The tasks that are independent of each other run in parallel; the rules of the package (`AGENTS.md`) say who owns each piece of state.
- Run: `bunx taskrock-review@github:tailrocks/taskrock#<commit> <draft folder>`, where `<commit>` is the 40 hexadecimal characters of the commit that the release tag points to (a tag can be moved by whoever can push it, a commit cannot), or `bun packages/taskrock-review/src/cli.ts <draft folder>` from a clone. An npm package is not part of this plan.
- Marks file: `<draft>/.review/marks.json`, schema 1, committed on the planning branch as the approval record.
- Round 6 (R6-D3, R6-D6, R6-D7, R6-D8): the gate is a repository of its own, `ChainArgos/taskrock-gate`, with one workflow and `pin.json`; `Gate spike` measures the GitHub behaviour that its rules rely on before the owner builds it, and blocks the owner tasks `Protect the organization config and the apply gate` and `Create the apply credential`; the workflow reads no journal, marks or result file from the agent's commit.

## Not yet specified

None.

## Out of scope

- Importing, editing or creating issues from the app.
- The schema explorers and the lineage views (the epic "Plan preview: schema explorers").

## Done when

- [ ] `gh api repos/tailrocks/taskrock/issues/<number of this issue>/sub_issues --paginate --jq '[.[] | select(.state == "open")] | length'` prints `0`
- [ ] `cd packages/taskrock-review && bun install --frozen-lockfile && bun run check` exits 0
- [ ] `K=$(gh api -H "Accept: application/vnd.github.raw" repos/tailrocks/taskrock-plugins/contents/plugins/taskrock/skills/taskrock-plan/SKILL.md); test "$(printf '%s' "$K" | grep -c 'taskrock-review@github:tailrocks/taskrock#v')" -eq 0 && test "$(printf '%s' "$K" | grep -cE 'taskrock-review@github:tailrocks/taskrock#[0-9a-f]{40}')" -gt 0` exits 0 (the skill pins the review app by commit, never by tag)
