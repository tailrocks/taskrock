+++
key = "T-MIGRATE"
title = "Convert the ChainArgos roadmap into one draft"
type = "Task"
parent = "E-MIGRATE"
blocked_by = ["T-MULTI", "T-SIZE", "T-QUALITY", "T-RISKS"]
milestone = "v0.7.0"
agent = "tailrocks-architect"
runtime = "claude"
model = "claude-sonnet-5-5"
effort = "high"
review_agent = "tailrocks-code-reviewer"
review_runtime = "codex"
review_model = "gpt-6.2-sol"
review_effort = "high"
+++
## Outcome

The ChainArgos roadmap is one draft on a planning branch of its repository: one `plan.toml`, one subfolder for each of the 19 plans, unique keys, every cross-plan blocker an ordinary key, one milestone for each wave, titled `W<n> <name>` (the key `wave` of a milestone comes with the task `Waves as ordered milestones` in 0.8.0: this draft does not use it), a `size` on every task, `_shared/estimate.toml`, a `_shared/story.md`, and `taskrock check` clean on it. The review app opens it (the task `Open the converted ChainArgos draft in the review app` proves that).

## Decisions already made

- Input: the 19 plan folders of the ChainArgos roadmap, as the planner of the ChainArgos session lists them in the first comment of this issue before it is applied, and the executive words of the roadmap session (the hand-written headline, problem, order and risks), which the planner puts into the ChainArgos planning repository first: they are not in the public repository of taskrock. This task does not run before that comment exists.
- Shape (the rules of the task `A draft of 19 plans in subfolders`): one key space; prefix every key with its plan number (`P03-A0-1`); a cross-plan blocker is the plain key of the other plan's issue; one subfolder for each plan; the wave in the title of each milestone of `plan.toml`; the draft on a branch `plans/chainargos` of the ChainArgos planning repository until `apply` finishes with exit code 0. Do the conversion with a Bun script in strict TypeScript that you keep in the planning branch next to the draft (`plans/chainargos/_tools/convert.ts`; a folder that starts with `_` is skipped by `check`), so a rerun after the owner's review round produces the same files.
- Repair the defects of the old converter while converting, because `check` now refuses them: no title ends with `...`; no title is only a code or starts with `In <repository>`; every task has real Steps (a task whose steps were dropped by the old converter gets them back from its plan, and a task that truly has none says what a builder does); no Done when box reads a plan file; owner tasks that an agent can do are agent tasks (a human appears only for a signature, a legal opinion, a payment or an identity check, reduced to an approval).
- Sizes and the estimate: give every Task and Bug a `size` (XS to XL; 0.5 day for an M task in one lane is the accepted calibration) and write `_shared/estimate.toml` (lanes for `platform`, `platform-gateway`, `infrastructure`, `platform-proto` fixed; waits such as the 21 days of the Reth trace backfill; the owner's no-work days).
- `_shared/story.md`: the executive words (headline, problem, order and why, year end) written from those words, in the headings that the review app reads; the Initiative of each plan has an `Outcome`, a `Why` and a `Risks` section.
- Output: `taskrock check <draft> --json | jq -e '.ok and .complete'` is clean; the convert script is idempotent (two runs give identical files); the numbers before and after are in the pull request: issues, tasks, cross-plan blockers, titles repaired.
- The owner then reviews the draft in the review app; no issue is created by this task. This task does not wait for the review app: its inputs are the draft rules, the sizes, the quality rules and the `Risks` section.

## Steps

1. Read the first comment of the issue for the input locations.
2. Write `_tools/convert.ts` and its test on two plans.
3. Convert the 19 plans; repair the defects; add sizes, `estimate.toml` and `story.md`.
4. Run `taskrock check` until it is clean.
5. Run the Done when commands and put the counts in the pull request.

## Done when

- [ ] `taskrock check <ChainArgos draft folder> --json | jq -e '.ok and .complete and (.issues | length) > 900'` exits 0
- [ ] `taskrock check <ChainArgos draft folder> --json | jq -e '[.issues[] | select((.type == "Task" or .type == "Bug") and .size == null and .routing.agent != "Owner")] | length == 0'` exits 0
- [ ] `taskrock check <ChainArgos draft folder> --json | jq -e '[.issues[].key] | (length == (unique | length))'` exits 0
- [ ] `bun <ChainArgos draft folder>/_tools/convert.ts --check` exits 0 (a second run changes nothing)

## Out of scope

- Creating issues: the owner reviews the draft first.
- The schema files, the lineage files and the proto build (the next task).
