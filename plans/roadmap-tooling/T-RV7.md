+++
key = "T-RV7"
title = "The issue page by draft key and the milestone list"
type = "Task"
parent = "E-REVIEW"
blocked_by = ["T-RV6", "T-QUALITY"]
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

`#/issue/<key>` shows one issue as the builder will read it: sections as safe HTML, parents, what blocks it and what it unblocks, its routing, its mark state and the verdict controls. `#/milestones` and `#/milestone/<title>` list the milestones of the plan and the issues of one. Nothing else of the GitHub imitation is kept: no organization, project or search page, no invented issue number, no fake field.

## Decisions already made

- Package root: `packages/taskrock-review/` of `tailrocks/taskrock`. Every relative path below is relative to it and every command runs in it. `taskrock` means the binary of this checkout: run `cargo build --locked -p taskrock` once at the repository root and put `<repository root>/target/debug` first on `PATH`. The tests find the binary through `test/helpers/taskrock.ts`, and the environment variable `TASKROCK_BIN` overrides its path.
- The prototype is the commit with the subject `chore(review): import the review page prototype` (find it with `git log --grep '^chore(review): import the review page prototype' --format=%H main`). It holds the review page of the roadmap session in the layout of its snapshot: flat `src/`, `server/`, `test/` and `scripts/`. Read a file with `git show <that commit>:packages/taskrock-review/<path>`. A task ports from it: copy a file, adapt it to the types of this package and split it when it is over 400 lines. A behavior that a test of the prototype checks must still be checked by a test of this package; the task names those tests.
- Owner decision of 2026-12-08: the app keeps only the issue page (by draft key) and the milestone list. Port `src/issue.ts` (120 lines) and the milestone views of `src/issues.ts` of the prototype. Do not port `org.ts`, `project.ts`, `query.ts`, `search.ts`, the repository header or the issue list.
- Never print `#<n>` for an issue that is not on GitHub yet: show the key (`T01`). Routes use the key: `#/issue/<percent-encoded key>`. Do not show the fields that the prototype invented (`Status Open`, `Runtime`, `Development`, `0% Done`); the page shows only values of the report and of the marks.
- `Route` gets `{ kind: "issue"; key: IssueKey }`, `{ kind: "milestones" }` and `{ kind: "milestone"; title: string }`. An unknown key renders the not-found page with `no issue <key> in this draft` and the closest key when one is at most 2 edits away.
- Content of the issue page, in this order: a breadcrumb of the parents up to the root Initiative (links); one `<h1>` with the title and the key; chips for the type, the repository, the milestone (a link to its page), and the builder and reviewer agents; the mark-state chip with a word and an icon (`Not reviewed`, `Approved`, `Change asked`, `Question asked`, `Out of date: changed since you reviewed`), with the comment and, when the mark is out of date, a link `What changed` that the diff task fills in; each section as `<h2>` and its body from `GET /api/issue/<key>/sections` rendered by `renderMarkdown`; the sections load before the page paints, or space is reserved for them, so the page does not shift (layout shift under 0.05); `Blocked by` and `Unblocks` as lists of links with their state; the routing as a small table; the verdict controls of `T-RV6`. A red `hidden text` badge (a word and an icon) sits beside the title when any scanned field of the issue holds a hit of the contract `_spec/hidden-text.md` (`src/shared/hidden.ts`, a port of its reference scanner; the same classes as the core's rule `hidden-text`: `invisible-character`, `html-comment`, `link-reference-definition`). The scan covers the title, the routing strings and every section heading and body, not only the body. The title, the milestone and the other displayed strings pass through `revealHidden` in every list, the Map, the export and the heading, so a hidden character shows as `‹U+202E›`, and a row of a list with a hit carries the badge word. The badge lists each hit with its field, class, code point and line. `src/shared/hidden.ts` is tested against `test/data/hidden-text-vectors.json`, a copy of `_spec/hidden-text-vectors.json` of the plan branch (and byte-identical to `crates/taskrock/tests/data/hidden-text-vectors.json`, which `T-RVE2E` checks); raw HTML renders as text, so a tag is visible and is not a hit. The badge offers `Show raw text`, a view of the raw body in a `<pre>` in which each hit is a visible `U+XXXX` token with its name. Simple mode shows no repository name or key in the headline; Advanced adds the front matter table.
- The milestone list: one row for each milestone in plan order with its description, its issue counts by type and the progress sentence of `facts`; a milestone page lists its issues grouped by part, each row a link with the state chip. The page has one filter box, which matches milestone names, the titles of the issues and their keys, and lists the matching issues as rows with the state chip; `/` focuses it from any page (it opens `#/milestones` first). This is not the search page of the prototype and is not a second one: it filters this list only. The counts `Reviewed <n> of <m>` of a milestone page and of the list are patched when a mark changes, and are right on a direct load and on a reload.
- Walking the issues: the issue route carries the list that the owner came from (a milestone, a part or a review filter, as a query value); Previous and Next and the keys `j` and `k` walk that list, replace the history entry and do not add one for each issue; `j` on the last row of a page goes to the next page with its first row focused; `n` goes to the next issue that has no mark or is out of date; at the end of the list the live region says `End of the list`.
- The findings page links each finding that has a key to its issue.
- Tests: `test/issue-page.test.ts` (`happy-dom`): the sections are in the order of the issue; a body with `<script>` and `<img onerror>` renders with neither; an external link has `rel="noopener noreferrer"`; a mark with the current hash shows `Approved`, the same mark after the hash changed shows `Out of date`; `Blocked by` and `Unblocks` hold the right keys on `fixtures/draft-roadmap`; an unknown key gives the not-found page with a suggestion; no `#<digits>` text anywhere on the page; one `<h1>`; `test/hidden-vectors.test.ts` (every row of `test/data/hidden-text-vectors.json` gives exactly its hits; this test is the apply gate for the first real run, with `T-RVE2E`); `a_hidden_line_shows_a_badge_and_the_raw_text` (an unclosed comment, a link reference definition, tag characters, U+202E in a title and `<font color=#fff>`: each either renders visibly as text or raises the badge, and the raw view lists the code point); `a_hidden_title_character_is_revealed_in_every_list`. `test/milestones.test.ts`: order, counts, an issue with no milestone is listed under `No milestone`, the filter finds an issue by a word of its title and by its key, and the counts of a direct load equal the counts after marking. `test/journeys/walk.test.ts`: from a milestone of 69 issues, 30 presses of `j` cross to page 2; 20 presses on the issue page add no history entry; `n` skips approved issues. Journey `test/journeys/issue.test.ts`: open an issue from the findings page, approve it, reload, the state survives; layout shift measured below 0.05; axe smoke check on `#/issue/<key>` and `#/milestones`; the page reads the same at 400 px.

## Steps

1. Write the tests.
2. Add the routes and the pages; port the markup of `issue.ts` and the milestone views.
3. Run the Done when commands.
4. List in the pull request each mutation and the test it turned red: print an invented number; render a section unsanitised; skip the out-of-date state.

## Done when

- [ ] `bun run check` exits 0
- [ ] `bun test test/issue-page.test.ts test/milestones.test.ts` exits 0 and its summary has no `fail`
- [ ] `bun test test/journeys/issue.test.ts` exits 0 with Chrome installed
- [ ] `git ls-files --error-unmatch test/issue-page.test.ts test/milestones.test.ts > /dev/null && ! git ls-files src | grep -E '(org|project|query|search)\.ts$'` exits 0 with no output (the two test files of this task are tracked first, so an empty `src` cannot pass)
- [ ] `mise run check` exits 0

## Out of scope

- The diff of an out-of-date issue (its own task) and the reply under a question (its own task).
- Editing the issue text: the app never writes the draft.

## Capabilities

Declared in the plan and approved with this draft's digest. A builder session gets the service-account token of each vault under `credentials` and no other, and writes outside a pull request only through the protected workflow named in `external_writes`; the launcher reads this block from the approved commit, never from the issue text.

```toml
credentials = []
external_writes = []
grants = []
denies = ["github-issues:write"]
owner_login = false
admin_scope = false
risk = ["external-write"]
```
