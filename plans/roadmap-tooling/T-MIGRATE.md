+++
key = "T-MIGRATE"
title = "Convert the ChainArgos roadmap into one draft"
type = "Task"
parent = "E-MIGRATE"
blocked_by = ["T-MULTI", "T-SIZE", "T-QUALITY", "T-RISKS", "T-CFGPULL", "T-WAVE", "T-DEAD", "T-OWNER", "T-NAME19"]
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

The ChainArgos roadmap is one draft on a planning branch of its repository: one `plan.toml`, one subfolder for each of the 19 plans, unique keys, every cross-plan blocker an ordinary key, one milestone for each wave, titled `W<n> <name>` and carrying `wave = <n>` (the rules of `Waves as ordered milestones`, `check refuses a Done when that waits on its own issue` and `check refuses an owner spelled in two ways` are in the binary that checks this draft, so a blocker in a later wave, a Done when that waits on itself and an owner spelled two ways are findings here), a `size` on every task, `_shared/estimate.toml`, a `_shared/story.md`, and `taskrock check` clean on it. The review app opens it (the task `Open the converted ChainArgos draft in the review app` proves that).

## Decisions already made

- Input: the 19 plan folders of the ChainArgos roadmap and the executive words of the roadmap session (the hand-written headline, problem, order and risks), as the task `Name the 19 plan folders and the executive words` lists them in its comment (the repository, folder and file of each; they are not in the public repository of taskrock). This task waits for that task, so the comment exists.
- Shape (the rules of the task `A draft of 19 plans in subfolders`): one key space; prefix every key with its plan number (`P03-A0-1`); a cross-plan blocker is the plain key of the other plan's issue; one subfolder for each plan; the wave in the title and in the `wave` key of each milestone of `plan.toml`, and every blocker in the same wave or an earlier one (or the converter reports the pair and stops); the draft on a branch `plans/chainargos` of the ChainArgos planning repository until `apply` finishes with exit code 0. Do the conversion with a Bun script in strict TypeScript that you keep in the planning branch next to the draft (`plans/chainargos/_tools/convert.ts`; a folder that starts with `_` is skipped by `check`), so a rerun after the owner's review round produces the same files.
- Repair the defects of the old converter while converting, because `check` now refuses them: no title ends with `...`; no title is only a code or starts with `In <repository>`; every task has real Steps (a task whose steps were dropped by the old converter gets them back from its plan, and a task that truly has none says what a builder does); no Done when box reads a plan file; owner tasks that an agent can do are agent tasks (a human appears only for a signature, a legal opinion, a payment or an identity check, reduced to an approval).
- Sizes and the estimate: give every Task and Bug a `size` (XS to XL; 0.5 day for an M task in one lane is the accepted calibration) and write `_shared/estimate.toml` (lanes for `platform`, `platform-gateway`, `infrastructure`, `platform-proto` fixed; waits such as the 21 days of the Reth trace backfill; the owner's no-work days).
- `_shared/story.md`: the executive words (headline, problem, order and why, year end) written from those words, in the headings that the review app reads; the Initiative of each plan has an `Outcome`, a `Why` and a `Risks` section.
- Configs: run `taskrock config pull ChainArgos <draft>/_shared/configs` and `taskrock config pull tailrocks <draft>/_shared/configs` first (the task `taskrock config pull`), and check with them: the draft must be clean against the real formats of both organizations, not only the built-in ones, because `apply` uses the real ones.
- Output: `taskrock check <draft> --json --config ChainArgos=<draft>/_shared/configs/ChainArgos.toml --config tailrocks=<draft>/_shared/configs/tailrocks.toml | jq -e '.ok and .complete'` is clean; the convert script is idempotent (two runs give identical files); the numbers before and after are in the pull request: issues, tasks, cross-plan blockers, titles repaired.
- The owner then reviews the draft in the review app; no issue is created by this task. This task does not wait for the review app: its inputs are the draft rules, the sizes, the quality rules and the `Risks` section.

## Steps

1. Read the comment of the task `Name the 19 plan folders and the executive words` for the input locations.
2. Write `_tools/convert.ts` and its test `_tools/convert.test.ts` on two plans, with the test `migrate_refuses_a_wave_order_violation` (a fixture of two plans in which a task of `W1` is blocked by a task of `W2`: `taskrock check` on the converted output exits 1 with the wave-order line, and the converter stops before it writes a draft).
3. Convert the 19 plans; repair the defects; add sizes, `estimate.toml` and `story.md`.
4. Run `taskrock check` until it is clean.
5. Run the Done when commands and put the counts in the pull request.

## Done when

- [ ] `taskrock check <ChainArgos draft folder> --json --config ChainArgos=<ChainArgos draft folder>/_shared/configs/ChainArgos.toml --config tailrocks=<ChainArgos draft folder>/_shared/configs/tailrocks.toml | jq -e '.ok and .complete and (.issues | length) > 900 and ([.plan.summary.configs[].config | startswith("sha256:")] | all)'` exits 0 (every owner was checked with its real config, none with `default`)
- [ ] `taskrock check <ChainArgos draft folder> --json | jq -e '[.issues[] | select((.type == "Task" or .type == "Bug") and .size == null and .routing.agent != "Owner")] | length == 0'` exits 0
- [ ] `taskrock check <ChainArgos draft folder> --json | jq -e '[.issues[].key] | (length == (unique | length))'` exits 0
- [ ] `bun <ChainArgos draft folder>/_tools/convert.ts --check` exits 0 (a second run changes nothing)
- [ ] `bun test <ChainArgos draft folder>/_tools/convert.test.ts` exits 0 and its summary has no `fail` (it includes `migrate_refuses_a_wave_order_violation`)
- [ ] `taskrock check <ChainArgos draft folder> --json | jq -e '([.plan.milestones[].wave] | all(. != null)) and ([.findings[] | select(.rule == "wave-order")] | length == 0)'` exits 0 (every milestone has a wave and no blocker sits in a later wave)

## Out of scope

- Creating issues: the owner reviews the draft first.
- The schema files, the lineage files and the proto build (the next task).
