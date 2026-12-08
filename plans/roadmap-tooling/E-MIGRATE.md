+++
key = "E-MIGRATE"
title = "The ChainArgos roadmap as one reviewed draft"
type = "Epic"
parent = "INIT"
milestone = "v0.8.0"
+++
## Outcome

- The 19 plans of the ChainArgos roadmap are one draft that `taskrock check` accepts and the review app opens.
- Its schemas are real files in `_shared/` with lineage, and `taskrock-review check` accepts it.

## Decisions already made

- This is the owner's separate plan, done by agents on a planning branch of the ChainArgos repository. It starts when the shape is proved by the multi-plan fixture and the review app can show the executive view; it creates no issue.
- The conversion is repeatable: one script in strict TypeScript, kept on the planning branch, so a second review round regenerates the draft.
- Train B, the owner's own use of the loop: it starts when the executive view exists.

## Not yet specified

None.

## Out of scope

- Creating the ChainArgos issues: the owner reviews first, then `apply` runs with the signed receipt.

## Done when

- [ ] `gh api repos/tailrocks/taskrock/issues/<number of this issue>/sub_issues --paginate --jq '[.[] | select(.state == "open")] | length'` prints `0`
- [ ] `taskrock check <ChainArgos draft folder> --json | jq -e '.ok and .complete'` exits 0
