+++
key = "T-RV10"
title = "The dependency map inside a milestone and inside an epic"
type = "Task"
parent = "E-REVIEW"
blocked_by = ["T-RV5", "T-RV7"]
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

`#/map/<milestone>` shows one milestone as lanes of epics, and `#/map/<milestone>/<epic>` shows one epic as numbered steps. A task opens as a card with a link to its issue page. The map is the only drawing of the blockers between epics. The big-picture level and the Proposal page do not exist.

## Decisions already made

- Package root: `packages/taskrock-review/` of `tailrocks/taskrock`. Every relative path below is relative to it and every command runs in it. `taskrock` means the binary of this checkout: run `cargo build --locked -p taskrock` once at the repository root and put `<repository root>/target/debug` first on `PATH`. The tests find the binary through `test/helpers/taskrock.ts`, and the environment variable `TASKROCK_BIN` overrides its path.
- The prototype is the commit with the subject `chore(review): import the review page prototype` (find it with `git log --grep '^chore(review): import the review page prototype' --format=%H main`). It holds the review page of the roadmap session in the layout of its snapshot: flat `src/`, `server/`, `test/` and `scripts/`. Read a file with `git show <that commit>:packages/taskrock-review/<path>`. A task ports from it: copy a file, adapt it to the types of this package and split it when it is over 400 lines. A behavior that a test of the prototype checks must still be checked by a test of this package; the task names those tests.
- Owner decision of 2026-12-08: remove the Map level 0 and the Proposal page; keep levels 1 and 2 as the dependency drill-down. Port `src/map.ts` (592 lines), `src/map-edges.ts` (189) and the data of `src/mapdata.ts` that levels 1 and 2 use, onto the model of `T-RV5`. Do not port level 0, its `Longest path` strip, its `Walk me through it` button, or `proposal.ts`. Split into `src/app/map/{data,level1,level2,card,edges}.ts`, each at most 400 lines.
- Routes: `Route` gets `{ kind: "map"; at: { level: 1; milestone: string } | { level: 2; milestone: string; epic: IssueKey }; params: { t: IssueKey | null; focus: IssueKey | null; mine: boolean } }`, parsed with zod; an unknown milestone, epic or task key renders the not-found page that names it. `#/map` with nothing after it redirects (by `replaceState`) to the first milestone that has an issue. The Advanced navigation has `Map`; every entry to a map is from the plan chart, a part page or an issue page (`Dependencies`).
- `src/app/map/data.ts` (pure): `lanes(milestone): readonly Lane[]` with `Lane = { initiative: Issue | null; epics: readonly EpicBox[] }` and `EpicBox = { epic: Issue; tasks: readonly Issue[] }` (a lane is the root Initiative of its epics; epics with no Initiative form the lane titled `Other`); `steps(milestone, epic): readonly (readonly Issue[])[]` groups the tasks of the epic by dependency depth inside the milestone (depth 1 has no blocker in it); `crossLinks` counts blockers between epics.
- Level 1: lanes run down; each epic is a box with its title and one square for each task (an owner task has the owner hue and an icon); the longest chain of the milestone is always drawn and numbered; every other link appears only in focus mode (select or focus a box: its links are drawn, the rest dims); at most 12 boxes show first, then the button `Show <n> more`. Level 2: the tasks as a vertical list of numbered steps; focus mode marks what a task needs and what it unlocks. Card: a drawer with the title, one line from the first sentence of `Outcome`, the waits-for and unblocks lists, the repository, `You` for an owner task, and the link `Full details` to the issue page; `Escape` closes it and returns focus to the square.
- A toggle `Your tasks` sets `mine=1`; with it only owner tasks are counted and shown. Every control is reachable by keyboard; the focus ring is visible; targets are at least 24 by 24 CSS pixels; motion only under `prefers-reduced-motion: no-preference`; colour never carries a meaning alone (a word and an icon too). At 400 px lanes stack.
- Tests: `test/map-lanes.test.ts` (lanes group epics by Initiative and put the rest in `Other`; `steps` depth on a chain of three; `crossLinks`); `test/level1.test.ts` (the 13th box is behind `Show 1 more`; `mine=1` keeps only owner tasks; the card closes on `Escape`; no link is drawn without focus except the longest chain); route round trip for both levels and an unknown epic; journey `test/journeys/map.test.ts` (shots at 400, 700 and 1280 px in light and dark: no console error, no sideways scroll, no target under 24 px; axe smoke check; Esc returns focus). `scripts/shoot-map.ts` (port of the prototype's `shoot-v3` idea, taking `<base url> [out dir]`) writes the pictures and fails on a console error, an exception or an overflow.

## Steps

1. Write the tests.
2. Port and split the map code; add the routes.
3. Write `scripts/shoot-map.ts`.
4. Run the Done when commands.
5. List in the pull request each mutation and the test it turned red: draw every link by default; drop the `Other` lane; ignore `mine`; keep a route to level 0.

## Done when

- [ ] `bun run check` exits 0
- [ ] `bun test test/map-lanes.test.ts test/level1.test.ts` exits 0 and its summary has no `fail`
- [ ] `bun test test/journeys/map.test.ts` exits 0 with Chrome installed
- [ ] `test "$(ls src/app/map/*.ts | wc -l | tr -d ' ')" -ge 5 && wc -l src/app/map/*.ts | awk '$2 != "total" && $1 > 400' | wc -l` prints `0` (the five files of the split exist, and none is over 400 lines)
- [ ] `test -s src/app/map/level1.ts && ! { grep -rn "level: 0\|Longest path strip\|proposal" src/app | grep -v test; }` exits 0 with no output
- [ ] `mise run check` exits 0

## Out of scope

- Dates: no bar in the map has a date.
- The plan chart (its own task).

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
