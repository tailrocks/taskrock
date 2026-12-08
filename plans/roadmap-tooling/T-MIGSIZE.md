+++
key = "T-MIGSIZE"
title = "Size the converted ChainArgos tasks, write the estimate and the story"
type = "Task"
parent = "E-MIGRATE"
blocked_by = ["T-MIGRATE", "T-SIZE"]
milestone = "v0.7.0"
agent = "tailrocks-architect"
runtime = "claude"
model = "claude-sonnet-5-5"
effort = "medium"
review_agent = "tailrocks-code-reviewer"
review_runtime = "codex"
review_model = "gpt-6.2-sol"
review_effort = "medium"
+++
## Outcome

Every Task and Bug of the converted ChainArgos draft that an agent builds has a `size`, computed from a stated table and not from judgment. The draft has `_shared/estimate.toml` (the input of the timeline) and `_shared/story.md` (the executive words), and `taskrock check` is still clean. The conversion itself is `T-MIGRATE`; this task adds the three things that the timeline and the executive view read.

## Decisions already made

- The size rule is a table over two counts of the issue itself. `steps` is the number of numbered lines under `## Steps`. `boxes` is the number of lines that start `- [ ]` under `## Done when`. The class of `steps`: 0 to 2 `XS`, 3 to 4 `S`, 5 to 6 `M`, 7 to 8 `L`, 9 or more `XL`. The class of `boxes`: 0 to 2 `XS`, 3 `S`, 4 to 5 `M`, 6 to 7 `L`, 8 or more `XL`. The size is the larger of the two classes (`XS` < `S` < `M` < `L` < `XL`). An Owner task (`agent = "Owner"`) has no size. Nothing else decides a size: no risk, plan or wave.
- New script `_tools/size.ts` in the draft folder (next to `convert.ts`; strict TypeScript for Bun): `bun _tools/size.ts <draft>` writes `size = "<class>"` into the front matter of each Task and Bug that has none or a different one, and creates `_shared/estimate.toml` only when it is absent; a second run changes nothing. `bun _tools/size.ts --check <draft>` recomputes every size and exits 1 on the first issue whose `size` differs from the table, printing its key. Run it after `convert.ts`; a rerun of both in order gives identical files.
- `_shared/estimate.toml` has the format of `src/adapters/estimate.ts` of the task `Sizes and estimate.toml reach the snapshot`: `start` (the day the draft is first written, `YYYY-MM-DD`), `target = "2026-12-31"`, `agent_hours_per_day = 24`, `[hours]` `XS = 1.5`, `S = 3`, `M = 12`, `L = 24`, `XL = 48` (0.5 day for an M task in one lane is the accepted calibration), `[scenarios]` `fast = 0.7`, `plan = 1.0`, `slow = 1.6`, `[lanes]` with `default = 1`, `fixed = ["ChainArgos/platform", "ChainArgos/platform-gateway", "ChainArgos/infrastructure", "ChainArgos/platform-proto"]`, `[wait]` keyed by the key of the issue that waits (the 21 days of the Reth trace backfill, `"21d"`), `[owner]` `default_days = 1` and the owner's no-work dates.
- `_shared/story.md`: the executive words (headline, problem, order and why, year end), written from the file that the comment of the task `Name the 19 plan folders and the executive words` names, under exactly the headings `## Headline`, `## Problem`, `## Order and why` and `## Year end`, which the review app reads. No sentence of it is a count or a date that the draft could compute (the app computes those).
- Test `_tools/size.test.ts`: `size_is_the_larger_of_the_two_classes` (steps 2 and boxes 5 gives `M`; steps 8 and boxes 1 gives `L`), `a_task_with_no_steps_and_no_boxes_is_xs`, `an_owner_task_has_no_size`, `a_second_run_changes_nothing`.
- This task changes only files of the draft (the planning branch of the ChainArgos repository), never this repository.

## Steps

1. Write `_tools/size.test.ts` and see it fail.
2. Write `_tools/size.ts`.
3. Run it on the converted draft and write the result into the same pull request branch.
4. Write `_shared/story.md` from the executive words.
5. Read `_shared/estimate.toml` against the format above.
6. Run the Done when commands.

## Done when

- [ ] `taskrock check <ChainArgos draft folder> --json | jq -e '([.issues[] | select((.type == "Task" or .type == "Bug") and .size == null and .routing.agent != "Owner")] | length == 0) and ([.issues[] | select(.size != null)] | length > 0)'` exits 0 (no agent task is unsized, and sizes exist)
- [ ] `bun <ChainArgos draft folder>/_tools/size.ts --check <ChainArgos draft folder>` exits 0 (every size equals the table)
- [ ] `bun test <ChainArgos draft folder>/_tools/size.test.ts` exits 0 and names the four tests above
- [ ] `bun -e 'const e = Bun.TOML.parse(await Bun.file(process.argv[1]).text()) as Record<string, unknown>; for (const k of ["start", "target", "agent_hours_per_day", "hours", "scenarios", "lanes", "wait", "owner"]) if (!(k in e)) { console.error("missing " + k); process.exit(1); }' <ChainArgos draft folder>/_shared/estimate.toml` exits 0
- [ ] `grep -c '^## \(Headline\|Problem\|Order and why\|Year end\)$' <ChainArgos draft folder>/_shared/story.md` prints `4`
- [ ] `taskrock check <ChainArgos draft folder> --json | jq -e '.ok and .complete and .plan.story.path == "_shared/story.md"'` exits 0

## Out of scope

- The conversion, the keys and the key map (`T-MIGRATE`).
- Editing the estimate in the review app.
- Judging a size by hand: a size that looks wrong is a change of the table, in a pull request of its own.

## Capabilities

Declared in the plan and approved with this draft's digest. A builder session gets the service-account token of each vault under `credentials` and no other, and writes outside a pull request only through the protected workflow named in `external_writes`; the launcher reads this block from the approved commit, never from the issue text.

```toml
credentials = []
external_writes = []
grants = []
denies = []
owner_login = false
admin_scope = false
risk = ["data-migration"]
```
