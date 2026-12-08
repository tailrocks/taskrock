+++
key = "T-EXPAND"
title = "Expand a ChainArgos epic into a new draft that is reviewed before it is applied"
type = "Task"
parent = "E-MIGRATE"
blocked_by = ["T-MIGRATE", "T-SKILL", "T-APPLYWF"]
milestone = "v0.8.0"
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

The 30 "Plan X in detail" tasks of the converted ChainArgos draft have one written procedure, so that the tasks they write are never created unreviewed. An Epic marked `detail: epic` in its plan is written into the draft as the Epic and one planning task; its other rows are expanded later by that planning task. The expansion is a new draft folder, checked, reviewed in the same review app with its own approvals, and applied only through the apply workflow. The owner sees the effort of the expansion up front as an estimate, not as a surprise.

## Decisions already made

- Where the procedure lives: a new section `## Expanding an epic` in the plan skill of this repository, `plugins/taskrock/skills/taskrock-plan/SKILL.md`, after the section of the existing writer fan-out (step 2 of the list `Fan out writers` of the task `T-SKILL`), and one paragraph in `plugins/taskrock/skills/taskrock-plan/agents/` that a planning task of the roadmap quotes. The skill text is the only place; the 30 planning tasks say "follow `## Expanding an epic`" and repeat nothing.
- The procedure, in this order: (1) copy the epic's reference rows from the plan of the draft; (2) write a new folder `<planning repository>/plans/chainargos-expand-<epic key>/` with its own `plan.toml` (id `chainargos-expand-<epic key>`, the same repo, project and `[[milestones]]` titles as the draft and no `wave` on a milestone, as in the draft, so a task keeps its milestone title; each task file gets `wave = <n>`, the `wave` of the planning task of the Epic, so the review page puts it in that part), one file for each row, `parent` the key of the Epic that exists, `blocked_by` the planning task and the rows' own blockers; (3) `taskrock check <folder> --coverage` clean, with both organization configs; (4) open the folder in the review app (`bun packages/taskrock-review/src/cli.ts <folder> ...`), where it has its own `.review/marks.json`; (5) the owner reviews and approves it there; (6) the folder is applied only by the workflow of the task `T-APPLYWF` (`apply --marks`), never by a command that an agent runs with a write token. A step that skips (4) or (5) is a defect of the skill.
- The estimate: the Epic of a `detail: epic` plan has, as the last sentence of its Outcome, `Estimated tasks after expansion: <N>.` (written by the converter, `T-MIGRATE`); N is the count of its reference rows other than the planning task. The review page and the schedule read it. The planning task's Done when says, as a box, that the expansion is a new draft folder reviewed and approved before any apply.
- Sample: `plugins/taskrock/skills/taskrock-plan/examples/expand/` holds a three-row epic, its expansion folder and a `marks.json` that approves two of the three rows. `apply --dry-run <folder> --marks <folder>/.review/marks.json` on it exits 3 and names the third row as unapproved; with the third row approved it exits 0 and prints `would create 3`. A second sample, the same folder with no marks file, exits 3.
- The 30 planning tasks of the ChainArgos draft and the estimate sentence of their Epics are `T-MIGRATE`'s output (its Done when counts them); this task does not edit them, it makes their sentence `follow ## Expanding an epic` true.

## Steps

1. Write the sample folder and the two `apply --dry-run` expectations.
2. Write the section `## Expanding an epic` and the agent paragraph.
3. Run the Done when commands.

## Done when

- [ ] `grep -c '^## Expanding an epic$' plugins/taskrock/skills/taskrock-plan/SKILL.md` prints `1`
- [ ] `taskrock check plugins/taskrock/skills/taskrock-plan/examples/expand --coverage` prints `OK` and exits 0
- [ ] `taskrock apply plugins/taskrock/skills/taskrock-plan/examples/expand --dry-run --marks plugins/taskrock/skills/taskrock-plan/examples/expand/.review/marks.json` exits 3 and its output names the unapproved row
- [ ] `taskrock apply plugins/taskrock/skills/taskrock-plan/examples/expand --dry-run` exits 3 (no marks file: nothing is applied unreviewed)

## Out of scope

- Writing the expansion of any epic (each is the work of its planning task, when its wave starts).
- The apply workflow itself (`T-APPLYWF`) and the review app's handling of a second folder (the app already opens any draft folder).
- The estimate in the schedule (the schedule track of the plan reads the sentence).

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
