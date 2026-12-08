+++
key = "T-RV8"
title = "The executive view, generated from the draft"
type = "Task"
parent = "E-REVIEW"
blocked_by = ["T-RV7", "T-RISKS", "T-NEST"]
milestone = "v0.7.0"
agent = "tailrocks-frontend-engineer"
runtime = "claude"
model = "claude-sonnet-5-5"
effort = "high"
review_agent = "tailrocks-code-reviewer"
review_runtime = "codex"
review_model = "gpt-6.2-sol"
review_effort = "high"
+++
## Outcome

`#/` is an executive overview that a senior reader can use in five minutes, and `#/part/<key>` is one page for each part, and every word on them comes from the draft: the headline from the Initiative's Outcome, the problem from its Why, the risks from its Risks, what changes from the Epics' Outcomes, and what is needed from the owner, ordered by what each answer unblocks. An optional file `_shared/story.md` adds words and is hashed with the plan. No hand-written content file and no generator script exists any more.

## Decisions already made

- Vocabulary (round 3): a `part` is the `Part` of the task `The domain model, one facts module, the names table and the router`: a wave (one for each milestone when the draft has no wave), addressed by its `id` (`w3`, or `m0`) and holding the issues whose approval part it is, containers included. Where this task says `#/part/<key>`, an ask keyed by an Epic or by a root Initiative, or the Epic of a part, read `#/part/<id>`, an ask keyed by the part `id`, and an `Area` (an Epic of a root Initiative). The Epic-level blocks of the executive view are areas.
- Package root: `packages/taskrock-review/` of `tailrocks/taskrock`. Every relative path below is relative to it and every command runs in it. `taskrock` means the binary of this checkout: run `cargo build --locked -p taskrock` once at the repository root and put `<repository root>/target/debug` first on `PATH`. The tests find the binary through `test/helpers/taskrock.ts`, and the environment variable `TASKROCK_BIN` overrides its path.
- The prototype is the commit with the subject `chore(review): import the review page prototype` (find it with `git log --grep '^chore(review): import the review page prototype' --format=%H main`). It holds the review page of the roadmap session in the layout of its snapshot: flat `src/`, `server/`, `test/` and `scripts/`. Read a file with `git show <that commit>:packages/taskrock-review/<path>`. A task ports from it: copy a file, adapt it to the types of this package and split it when it is over 400 lines. A behavior that a test of the prototype checks must still be checked by a test of this package; the task names those tests.
- Owner decision of 2026-12-08: the executive view is in version 1 and is drawn from the draft. Port the layout and the Simple and Advanced modes of `src/story.ts`, `src/mode.ts` and the executive part of `src/main.ts`. The five-minute test is the one below: a senior reader can state what is proposed, the order, what is needed from them and the risks from the Overview alone. Simple mode is the default; Advanced only adds detail (the same counts and names, plus keys, repositories and links into the dependency map). Re-decide after the first real review pass.
- Not ported, deleted from the working tree if still there: `content/*.json`, `scripts/gen-proposal.ts`, `scripts/proposal-content.ts`, `src/proposal.ts`, the `Proposal` and `Content` types, and any plan-specific text. The hand-written words of the ChainArgos prototype are not in this repository (it is public); they become a `_shared/story.md` of the ChainArgos draft, written in the ChainArgos repository by the task that converts that roadmap, not here.
- Source of each block (`src/model/story.ts`, pure: `storyOf(model: Model, gates: readonly Gate[], story: PlanStory | null): Story`):
  - headline: the first bullet (or first paragraph) of the `Outcome` section of the root Initiative; with several root Initiatives, the Overview lists one block for each and the headline of the page is the `Headline` of `story.md` when it has one, else the plan id;
  - problem (`The problem today`): the `Why` section;
  - what changes (`What you get`): one card for each part, titled with the part's title, with the first three bullets of its `Outcome` (and `<n> more`) and its issue count; Advanced adds its milestone and a link to the part page;
  - risks: the bullets of the `Risks` section of the Initiative, each as written; a `None.` section shows `No risks were named`;
  - what we need from you: the decision queue (`decisionQueue` of `T-RV5`): each owner task by title and a link to its issue page (`#/issue/<key>`; the dependency map is a second, smaller link), with `unblocks <n> tasks`, in that order; the pill on an owner task reads `Plan text approved` and never `Approved` alone, because approving the text is not making the decision (the decision is made in the owner task, later); the heading counts them (`16 answers unblock 262 tasks`);
  - the order and why: one numbered line for each milestone in order with its description, a note that the order is the owner's priority and not a queue when the plan says so in `story.md`;
  - the Overview ends with the progress sentence of `facts` and a single primary button `Start review` that opens `#/review`.
- `_shared/story.md`: optional. The core prints it in `check --json` as `plan.story` (`{ path, hash, text }`) and covers it with `plan.hash` (the task that reads subfolders adds this). The app reads these headings: `## Headline` (replaces the headline), `## Problem` (replaces the problem), `## Order and why` (added after the order), `## Year end` (shown by the timeline task when there is a schedule). Other headings are ignored with a finding-style note on the findings page. Because the text is part of `plan.hash`, a change of it makes the plan approval stale and the owner re-approves it on the review page.
- Part page (`#/part/<key>`): the part's Outcome, its Decisions or Why where it has them, its issue counts, its owner tasks, its blockers and what it unblocks (other parts), its asks and the verdict controls of `T-RV6` with the scope named (`Approve <part title>: <n> issues`). The page lists what the button approves, in both modes: the owner tasks (title, link to the issue page) and the other issues one line each, grouped by Epic, and the number of rows equals the `n` of the button (a test, on `fixtures/draft-roadmap` and on a draft with 13 issues in a part); no sentence says `listed below` unless a list follows it. A part with no prose lists its children (title, one line, task count, owner tasks) and the conditional promise copy is not shown. Not-found, pending and error states as everywhere.
- The tour (`src/tour.ts`) is ported opt-in only: it never starts by itself; a `Walk me through it` link on the Overview starts it; each step names an element that exists; Esc returns focus to the opener through `restoreFocus`. Its steps are written for this generated view.
- Simple mode shows no key, repository name or wave tag. A pattern test over the rendered Simple pages of `fixtures/draft-roadmap` finds none of: a key of the draft, `owner/name`, the word `wave`.
- Tests: `test/story.test.ts` (each block from the fixture; every count equals the model's, none is stored; the headline is the first Outcome bullet; `story.md` replaces headline and problem; several roots give several blocks; the gates are in the order of `decisionQueue`; the heading count equals the queue's totals; a `None.` Risks section); `test/overview.test.ts` (`happy-dom`; the five-minute test as assertions: the first sentence is the headline; the problem, the cards, the gates and the risks are present in that order; one primary button); `test/part-page.test.ts` (the rows listed equal the number on the Approve button; the first decision card links to `#/issue/`; the pill reads `Plan text approved`; the counts of the page equal the model's); `test/pattern.test.ts` (Simple mode patterns); journeys `test/journeys/overview.test.ts` (no console error, no sideways scroll at 400, 700 and 1280 px in light and dark, axe smoke check on `#/` and a part page, the tour does not auto-start, Esc closes it and focus returns) and `test/journeys/mode.test.ts` (a mode switch keeps your place).
- Embedded sections of an issue (its `Outcome`, `Decisions`, `Steps`, `Done when`) show as collapsed, rendered markdown (a `details` that opens to the rendered text, never to raw source), and the part page has one `Expand all` and `Collapse all` control for them. The test is `embedded_sections_collapsed_and_part_expand_all`.

## Steps

1. Write the tests and the fixtures `story.md` (a copy of `fixtures/draft-roadmap` with a `_shared/story.md`).
2. Write `src/model/story.ts`, then port the views into `src/app/overview.ts`, `src/app/part.ts`, `src/app/tour.ts` (each at most 400 lines).
3. Delete every file of the prototype's content path that is still in the tree.
4. Run the Done when commands.
5. List in the pull request each mutation and the test it turned red: put the Why in the headline; ignore the queue order; show a key in Simple mode; start the tour by itself.

## Done when

- [ ] `bun run check` exits 0
- [ ] `bun test test/story.test.ts test/overview.test.ts test/part-page.test.ts test/pattern.test.ts` exits 0 and its summary has no `fail`
- [ ] `bun test test/journeys/overview.test.ts test/journeys/mode.test.ts` exits 0 with Chrome installed
- [ ] `git ls-files --error-unmatch test/story.test.ts test/part-page.test.ts > /dev/null && ! git ls-files . ':!docs' | grep -E '(^|/)(content/.*\.json|gen-proposal\.ts|proposal-content\.ts|proposal\.ts)$'` exits 0 with no output (the tests of this task are tracked first, so an empty folder cannot pass)
- [ ] `bun test test/part-page.test.ts -t 'embedded_sections_collapsed_and_part_expand_all' 2>&1 | grep -cE '^ *1 pass'` prints `1` (the one test of this task named `embedded_sections_collapsed_and_part_expand_all`; it prints `0` when the test is absent)
- [ ] `mise run check` exits 0

## Out of scope

- Dates and the year-end block: the timeline task adds them when there is a schedule.
- Writing the ChainArgos `story.md`.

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
