+++
key = "E-TIME"
title = "The computed timeline and the cut simulator"
type = "Epic"
parent = "INIT"
milestone = "v0.7.0"
+++
## Outcome

- The snapshot carries the size of each issue and the parsed `_shared/estimate.toml`.
- A pure `schedule()` computes, for the accepted and the capacity pace shown with equal weight, when each task, milestone and release finishes, the critical path and a verdict for each release.
- `#/timeline` draws it with the label `estimate` and a range, the Plan chart gets a Dates view, the Overview gets a year-end block, and the cut simulator shows the effect of dropping a part.

## Decisions already made

- Owner decision of 2026-12-08: a bar may appear only when it is computed from stored `size`, lanes and waits, is labelled `estimate` and has a range; no date is typed by hand. The schedule shows both paces with equal weight until the first wave gives a measured rate, and a tripwire compares real merges with both lines.
- All scheduling is in `packages/taskrock-review`; the core only prints `size`.
- Train B (the review loop). The tasks of this epic start when the snapshot carries sizes.

## Not yet specified

None.

## Out of scope

- Monte Carlo schedules and editing `estimate.toml` in the app.

## Done when

- [ ] `gh api repos/tailrocks/taskrock/issues/<number of this issue>/sub_issues --paginate --jq '[.[].state] | length > 0 and all(. == "closed")'` prints `true` (the epic has sub-issues and every one is closed; the old form printed `0` open for an epic with no sub-issue at all, and now prints `false`)
- [ ] `cd packages/taskrock-review && bun test test/schedule.test.ts test/cut.test.ts` exits 0 and has no `fail`
