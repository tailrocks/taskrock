+++
key = "E-MIGRATE"
title = "The ChainArgos roadmap as one reviewed draft"
type = "Epic"
parent = "INIT"
milestone = "v0.8.0"
+++
## Outcome

- The 19 plans of the ChainArgos roadmap are one draft that `taskrock check` accepts and the review app opens.
- Plans that are written after the first apply keep their schemas as real files in `_shared/` with lineage, and `taskrock-review check` accepts them. The first apply keeps its inline schema blocks: converting applied issues would change a draft that `apply` never updates.

## Decisions already made

- This is the owner's separate plan, done by agents on a planning branch of the ChainArgos repository. It starts when the shape is proved by the multi-plan fixture and the review app can show the executive view; it creates no issue.
- The conversion is repeatable: one script in strict TypeScript, kept on the planning branch, so a second review round regenerates the draft.
- Train B, the owner's own use of the loop: it starts when the executive view exists.
- The schema explorers are post-apply tooling. The schema converter refuses a draft that has a created issue (it exits 3), and no task rewrites the body of an issue that exists.
- The conversion has the rules that police it before it runs: waves, the Done when deadlock and owner casing ship in 0.6.0 and are blockers of the converter, and the input (the 19 folders and the executive words) has its own task.

## Not yet specified

None.

## Out of scope

- Creating the ChainArgos issues: the owner reviews first, then `apply` runs with the signed receipt.

## Done when

- [ ] `gh api repos/tailrocks/taskrock/issues/<number of this issue>/sub_issues --paginate --jq '[.[].state] | length > 0 and all(. == "closed")'` prints `true` (the epic has sub-issues and every one is closed; the old form printed `0` open for an epic with no sub-issue at all, and now prints `false`)
- [ ] `taskrock check <ChainArgos draft folder> --json | jq -e '.ok and .complete'` exits 0
