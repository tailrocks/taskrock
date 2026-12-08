+++
key = "T-MIGRATE"
title = "Convert the ChainArgos roadmap into one draft"
type = "Task"
parent = "E-MIGRATE"
blocked_by = ["T-MULTI", "T-QUALITY", "T-RISKS", "T-CFGPULL", "T-WAVE", "T-DEAD", "T-OWNER", "T-NAME19"]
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

The ChainArgos roadmap is one draft on a planning branch of its repository: one `plan.toml`, one subfolder for each of the 19 plans, unique keys that equal the keys of the plans except where two plans collide, every cross-plan blocker an ordinary key, every milestone title of the plans kept as it is (13 titles, R5-D15), the wave of every task written in its own `wave` key (R5-D21), the map `_shared/key-map.json` that says exactly which keys changed, and `taskrock check` clean on it (the rules of `check refuses a Done when that waits on its own issue` and `check refuses an owner spelled in two ways` are in the binary that checks this draft, so a Done when that waits on itself and an owner spelled two ways are findings here; a blocker in a later wave is refused by the converter and by the rule of `Waves as ordered milestones`, see the Decisions). The owner's approvals made on the review page before the conversion are carried by the key map (the task `Open the converted ChainArgos draft in the review app` shows how many). Sizes, the estimate and the story are the next task (`T-MIGSIZE`). The review app opens the draft (the task `Open the converted ChainArgos draft in the review app` proves that).

## Decisions already made

- Input: the 19 plan folders of the ChainArgos roadmap and the executive words of the roadmap session (the hand-written headline, problem, order and risks), as the task `Name the 19 plan folders and the executive words` lists them in its comment (the repository, folder and file of each, and the file `waves.json`; they are not in the public repository of taskrock). This task waits for that task, so the comment exists.
- Shape (the rules of the task `A draft of 19 plans in subfolders`): one key space; a cross-plan blocker is the plain key of the other plan's issue (after the key map below); one subfolder for each plan; every milestone title of the plans kept in `plan.toml` (no `wave` on any milestone, and a `wave` on every Task, Bug and Feature, see Milestones), and every blocker in the same wave or an earlier one by `waves.json` (or the converter reports the pair and stops); the draft on a branch `plans/chainargos` of the ChainArgos planning repository until `apply` finishes with exit code 0.
- Keys (the owner's decision R5-D7, so that approvals carry over): keep every key. A key that is unique across the 19 plans is written as it is. Only a key that two or more plans use (the review file of 2026-12-08 has 859 issues and 784 distinct keys: 56 keys collide, among them `INIT` in all 19 plans and `A0` to `A6` in plans 01 and 08) is renamed, by this rule and no other: the issue in the lowest-numbered plan keeps the key, and the issue of every other plan gets `P<plan number>-<key>` (`P08-A0-1`). So the number of renamed keys is the number of issues minus the number of distinct keys (75 on that file); the converter prints it. `_shared/key-map.json` is `{"<plan folder>/<old key>": "<new key>"}` with one entry for each renamed issue and no other entry (the plan folder is the folder name, `08-api-standards`). A blocker or a parent that names a renamed issue is written with the new key.
- Milestones and waves (R5-D15 and R5-D21, which replace the milestone rule of R5-D7): every one of the 13 milestone titles of the review file (`Plan 07 Naming`) is kept on its issues, so no approval goes stale from a milestone move, and nothing is renamed or mapped. `plan.toml` lists those titles and no `wave` on any of them (the rule `Waves as ordered milestones` demands a wave on every milestone or on none). The wave of an issue in the approval hash is its own `wave` key, else the `wave` of its milestone, and 11 of the 13 titles hold two to six waves (`Plan 07 Naming` holds W0, W1, W2, W4, W5 and W6, measured on 2026-12-08 from the review file and `schedule.json`), so one title cannot carry them: the converter writes `wave = <n>` (the number after `W` in `waves.json`, an integer from 0) in the front matter of every Task, Bug and Feature, read from `waves.json` (the file `schedule.ts` reads, keyed `<plan folder>/<key>`), and writes no `wave` on an Epic or an Initiative (its part is the wave of the first task below it that has one, as in the prototype). The hash input is unchanged (`docs/approval-hash.md` section 3), so an approval made on a part of the prototype stays valid and the review app keeps its parts `W0` to `W6`. A task that `waves.json` does not list is an error: the converter exits 1 and names it. The converter also reads the waves to refuse a blocker that sits in a later wave than the issue it blocks, and prints the pairs in `waveViolations`; the rule `Waves as ordered milestones` then checks the same on the draft. Do the conversion with a Bun script in strict TypeScript that you keep in the planning branch next to the draft (`plans/chainargos/_tools/convert.ts`; a folder that starts with `_` is skipped by `check`), so a rerun after the owner's review round produces the same files.
- Repair the defects of the old converter while converting, because `check` now refuses them: no title ends with `...`; no title is only a code or starts with `In <repository>`; every task has real Steps (a task whose steps were dropped by the old converter gets them back from its plan, and a task that truly has none says what a builder does); no Done when box reads a plan file; owner tasks that an agent can do are agent tasks (a human appears only for a signature, a legal opinion, a payment or an identity check, reduced to an approval).
- The converter prints its numbers with `bun <draft>/_tools/convert.ts --report`: a JSON object `{ "issues": N, "distinctKeys": D, "renamedKeys": R, "milestoneTitles": [<the milestone titles of the plan folders>], "waves": [<the distinct waves of `waves.json`, ascending integers>], "waveViolations": V, "detailEpics": E }`, counted from the 19 plan folders and the map it writes. Every count in this task's Done when and in its pull request comes from this report, never from a typed number.
- Epics of a plan row marked `detail: epic` (R5-D5): the converter writes the Epic and its one planning task only, and its other rows are not issues. The last sentence of the Outcome of such an Epic is exactly `Estimated tasks after expansion: <N>.`, N the number of its rows other than the planning task that are live or done. The Done when of its planning task has a box that says the expansion is a new draft folder, reviewed and approved in the same review app before any apply, following the section `## Expanding an epic` of the plan skill (`T-EXPAND`). `E` of the report is the number of such Epics (30 planning tasks on 2026-12-08).
- Sizes, the estimate and the story are `T-MIGSIZE` (it waits for this task); this task writes no `size`, `_shared/estimate.toml` or `_shared/story.md`. The Initiative of each plan has an `Outcome`, a `Why` and a `Risks` section.
- Configs: run `taskrock config pull ChainArgos <draft>/_shared/configs` and `taskrock config pull tailrocks <draft>/_shared/configs` first (the task `taskrock config pull`), and check with them: the draft must be clean against the real formats of both organizations, not only the built-in ones, because `apply` uses the real ones.
- Output: `taskrock check <draft> --json --config ChainArgos=<draft>/_shared/configs/ChainArgos.toml --config tailrocks=<draft>/_shared/configs/tailrocks.toml | jq -e '.ok and .complete'` is clean; the convert script is idempotent (two runs give identical files, the two maps included); the numbers of the report and the titles repaired are in the pull request.
- The owner then reviews the draft in the review app; no issue is created by this task. This task does not wait for the review app: its inputs are the draft rules, the sizes, the quality rules and the `Risks` section.

## Steps

1. Read the comment of the task `Name the 19 plan folders and the executive words` for the input locations.
2. Write `_tools/convert.ts` and its test `_tools/convert.test.ts` on three plans, with the test `migrate_refuses_a_wave_order_violation` (a fixture of two plans and a `waves.json` in which a task of `W1` is blocked by a task of `W2`: the converter exits 1, names the pair, prints `waveViolations` 1 with `--report` and writes no draft) the test `migrate_writes_the_wave_of_each_task` (a fixture of two plans and a `waves.json` that lists `W0` and `W3`: a Task gets `wave = 0` or `wave = 3` in its front matter, an Epic and an Initiative get none, `plan.toml` has no `wave`, `--report` prints `"waves": [0, 3]`, and a task that `waves.json` does not list makes the converter exit 1 and name it) and the test `keys_are_kept_except_collisions` (three plans that all have `INIT` and two that both have `A0-1`, plus one unique key: the lowest plan keeps `INIT` and `A0-1`, the others are `P02-INIT`, `P03-INIT`, `P02-A0-1`, the unique key is unchanged, `key-map.json` has exactly the three renamed entries, and a blocker on `02-x/A0-1` is written `P02-A0-1`).
3. Convert the 19 plans; repair the defects; write the key map.
4. Run `taskrock check` until it is clean.
5. Run the Done when commands and put the counts in the pull request.

## Done when

- [ ] `taskrock check <ChainArgos draft folder> --json --config ChainArgos=<ChainArgos draft folder>/_shared/configs/ChainArgos.toml --config tailrocks=<ChainArgos draft folder>/_shared/configs/tailrocks.toml | jq -e --slurpfile r <(bun <ChainArgos draft folder>/_tools/convert.ts --report) '.ok and .complete and (.issues | length) == $r[0].issues and $r[0].issues > 0 and ([.plan.summary.configs[].config | startswith("sha256:")] | all)'` exits 0 (the issue count equals the count the converter reports from the plan folders, 859 on 2026-12-08; every owner was checked with its real config, none with `default`)
- [ ] `taskrock check <ChainArgos draft folder> --json | jq -e --slurpfile r <(bun <ChainArgos draft folder>/_tools/convert.ts --report) --slurpfile m <ChainArgos draft folder>/_shared/key-map.json '($m[0] | length) == $r[0].renamedKeys and $r[0].renamedKeys == ($r[0].issues - $r[0].distinctKeys) and ([.issues[].key | select(test("^P[0-9]{2}-"))] | sort) == ($m[0] | [.[]] | sort)'` exits 0 (the renamed keys are exactly the colliding ones: no other key changed, and each renamed key is in the map)
- [ ] `taskrock check <ChainArgos draft folder> --json | jq -e --slurpfile r <(bun <ChainArgos draft folder>/_tools/convert.ts --report) '$r[0].detailEpics > 0 and ([.issues[] | select(.type == "Epic" and ([.sections[] | select(.heading == "Outcome") | .body] | any(test("Estimated tasks after expansion: [0-9]+\\.\\s*$"))))] | length) == $r[0].detailEpics and ([.issues[] | select(.type == "Task" and ([.sections[] | select(.heading == "Done when") | .body] | any(test("reviewed and approved before any apply"))))] | length) == $r[0].detailEpics'` exits 0 (every `detail: epic` Epic carries the estimate sentence and has its planning task with the review box)
- [ ] `taskrock check <ChainArgos draft folder> --json | jq -e --slurpfile r <(bun <ChainArgos draft folder>/_tools/convert.ts --report) '($r[0].milestoneTitles | length) > 0 and ([.plan.milestones[].title] | sort) == ($r[0].milestoneTitles | sort) and ([.issues[].milestone] | unique | sort) == ($r[0].milestoneTitles | sort)'` exits 0 (the draft has exactly the milestone titles of the plan folders, and every title is on at least one issue; a conversion that moved issues to wave milestones lists other titles and fails)
- [ ] `taskrock check <ChainArgos draft folder> --json | jq -e '[.issues[].key] | (length == (unique | length))'` exits 0
- [ ] `bun <ChainArgos draft folder>/_tools/convert.ts --check` exits 0 (a second run changes nothing, the key map included)
- [ ] `bun test <ChainArgos draft folder>/_tools/convert.test.ts` exits 0 and its summary has no `fail` and names `migrate_refuses_a_wave_order_violation` and `keys_are_kept_except_collisions`
- [ ] `bun <ChainArgos draft folder>/_tools/convert.ts --report | jq -e '.waveViolations == 0 and .issues > 0'` exits 0 (no blocker sits in a later wave by `waves.json`; the report is not empty)
- [ ] `taskrock check <ChainArgos draft folder> --json | jq -e '.ok and ([.findings[] | select(.rule == "wave-order")] | length == 0)'` exits 0 (the rule `Waves as ordered milestones` agrees with the converter)
- [ ] `taskrock check <ChainArgos draft folder> --json | jq -e --slurpfile r <(bun <ChainArgos draft folder>/_tools/convert.ts --report) '([.plan.milestones[].wave] | all(. == null)) and (($r[0].waves | length) > 0) and ([.issues[] | select(.type == "Task" or .type == "Bug" or .type == "Feature")] | (length > 0) and all(.wave != null)) and ([.issues[] | select(.wave != null) | .wave] | unique) == $r[0].waves'` exits 0 (no milestone has a wave, so none of the 13 titles had to move; every Task, Bug and Feature has its own wave; the waves in the draft are exactly the waves of `waves.json`)

## Out of scope

- Creating issues: the owner reviews the draft first.
- Sizes, the estimate and the story (`T-MIGSIZE`).
- Giving a milestone a wave, or renaming a milestone: R5-D15 keeps the 13 titles, and the wave is the key of each issue (R5-D21).
- The schema files, the lineage files and the proto build (`T-MIGSCHEMA`).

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
