+++
key = "T-RV6"
title = "The review client: one source of truth for marks, and the verdict controls"
type = "Task"
parent = "E-REVIEW"
blocked_by = ["T-RV4", "T-RV5"]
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

The browser keeps review state in exactly two places: what the server last said, and what is still on its way to the server. It never invents a mark, never loses the words the owner typed, sends the hash it showed and the version it started from with every write, shows a 409 as what the server holds now, and names the scope of every bulk approve. The verdict controls (Approve, Ask for change, Ask a question, comment box, Undo banner, drawer) are built on it and used by every page.

## Decisions already made

- Vocabulary (round 3): a `part` is the `Part` of the task `The domain model, one facts module, the names table and the router`: a wave (one for each milestone when the draft has no wave), addressed by its `id` (`w3`, or `m0`) and holding the issues whose approval part it is, containers included. Where this task says `#/part/<key>`, an ask keyed by an Epic or by a root Initiative, or the Epic of a part, read `#/part/<id>`, an ask keyed by the part `id`, and an `Area` (an Epic of a root Initiative). The Epic-level blocks of the executive view are areas.
- Package root: `packages/taskrock-review/` of `tailrocks/taskrock`. Every relative path below is relative to it and every command runs in it. `taskrock` means the binary of this checkout: run `cargo build --locked -p taskrock` once at the repository root and put `<repository root>/target/debug` first on `PATH`. The tests find the binary through `test/helpers/taskrock.ts`, and the environment variable `TASKROCK_BIN` overrides its path.
- The prototype is the commit with the subject `chore(review): import the review page prototype` (find it with `git log --grep '^chore(review): import the review page prototype' --format=%H main`). It holds the review page of the roadmap session in the layout of its snapshot: flat `src/`, `server/`, `test/` and `scripts/`. Read a file with `git show <that commit>:packages/taskrock-review/<path>`. A task ports from it: copy a file, adapt it to the types of this package and split it when it is over 400 lines. A behavior that a test of the prototype checks must still be checked by a test of this package; the task names those tests.
- Port `src/reviews.ts` (the `ReviewStore`, 385 lines) and `src/review-ui.ts` (307 lines) of the prototype, and the tests of `test/store.test.ts` and `test/journeys/core.test.ts` that cover them, adapting them to the model of `T-RV5` and the API of `T-RV4` (keys instead of `plan/key` ids, `hash` instead of `contentHash`, `updated` instead of `updatedAt`). Split into files of at most 400 lines: `src/app/review/store.ts`, `src/app/review/outbox.ts`, `src/app/review/bulk.ts`, `src/app/review/controls.ts`, `src/app/review/drawer.ts`.
- State, exactly two sources: `server: ReadonlyMap<IssueKey, ServerMark>` (the last answer, with `hash` and `updated`) and `pending: ReadonlyMap<IssueKey, Pending>` where `Pending` is a distinct type (`{ status, comment, seen, base, state: "queued" | "saving" | "failed" | "rejected" | "conflict", error?: string }`). A `get(key)` returns `{ kind: "server", mark } | { kind: "pending", pending } | { kind: "none" }`; it never fabricates an `updated` or an `outdated: false`. The prototype's third store (`drafts`) is deleted.
- Every write sends `seen` (the issue hash of the snapshot the page rendered) and `base` (the `updated` of the mark the page last saw, null for none). A 409 shows what the server holds now (`current`), keeps the owner's words in the box, offers `Use the current version` and `Save mine on top of it` (which resends with the new `seen` and `base`), and never retries by itself. A 4xx other than 409 is shown as a human sentence and has no Retry (it cannot work); a 5xx shows the `error` sentence that the server sent (not a generic one), says `may not have been saved`, reloads the marks, and offers Retry, except that a 503 which says the marks file cannot be read has no Retry (it cannot work until the file is fixed: the sentence says to fix the file and reload, and the words stay on the page); a lost connection says `may not have been saved`, reloads the marks, and offers Retry; a 200 whose body is not the expected JSON says that the server's answer was not understood (the page may be out of date), keeps the words and offers Retry, and shows no raw parser or schema error. A 409 that exists only because the text of the issue changed while the owner typed re-reads the mark and the hash and saves the owner's words again against the new text, with the page showing that the text is out of date and its diff; no message says `Reload the page`, and `Save mine on top of it` can never loop. Entries that are `failed`, `conflict` or `rejected` are written with their words to `sessionStorage` (in a `try`, so blocked storage is harmless) and restored as drafts when the store starts, so unsent words survive a reload.
- One blank test, imported from `src/shared/blank.ts` and used by this client and by `marks-schema.ts` (`MarkBody`, `AskBody`) and `replies-schema.ts`: `isBlank(s)` removes every character of the Unicode classes `\p{Cf}` (format, zero-width and bidi controls included), `\p{Zs}` (spaces, U+00A0 included) and `\p{Cc}`, and U+2800, U+3164 and U+FFFC, and is true when nothing is left; a ZWJ inside an emoji is not blank because the emoji stays. A request or a question that is blank is refused with the sentence `Write what to change` and never stored, and a reply whose `text` or `by` is blank is dropped. The test `a_blank_request_of_invisible_characters_is_refused` feeds U+200B, U+2800, U+3164, U+00A0, U+FEFF and U+2060 as the only comment to the client and to the server.
- Typing a comment with no verdict saves it as a question ("Ask a question"), with a visible chip `Saved as a question`; this direction blocks the gate and so can never approve by accident. The `typing` draft state is deleted. The comment box has `maxlength` 10,000 and a counter of Unicode code points (5,001 emoji read `5,001 of 10,000`), `dir="auto"`, and an empty request marks the field `aria-invalid` and ties the reason to it with `aria-describedby`.
- Bulk approve names its scope on the button: `Approve <part title>: <n> issues` for a part, `Approve everything: <n> issues` for the plan; the click sends one `POST /api/marks` with `seen` for exactly those keys and a fresh `opId`; the answer carries an Undo token; the banner says `Approved <n> issues. Undo` (and `Nothing changed` when every key was already approved at that hash); a lost response says `may not have been saved`, reloads the marks, and keeps the token when a repeat of the same `opId` returns it. Undo says how many it restored and which it `skipped` because they were written after the bulk. A failed pending entry that holds typed words is never settled away by a bulk. The request that a failed bulk can repeat (`name`, `ids`, `group`, `opId`) is kept in memory by the store and not in the DOM: the `Try again` button carries no `data-ids`, `data-op` or `data-name`, so an element forged into the page cannot name the keys of a bulk.
- The success banner closes by itself after 8 seconds unless the pointer or the focus is on it; a mark made with the keyboard leaves the focus where it was (the live region announces it, and Undo is one Tab away); an Undo whose token is gone (410) says `The marks stay as approved` with no Retry; a bulk that changed nothing says `Nothing changed` and has no Undo; the row of a part that is approved shows `Approved. Undo` in place of the Approve button; the drawer returns the focus to its opener on Escape. A part with an open ask counts as not approved in the ring and in every total that the page shows (one rule, from `T-RV11`). Remove review (the trash action), and the keyboard shortcuts `a`, `r` and `q` (Advanced; they stay switchable in Help) all go through the same Undo banner. Closing the drawer on every route change; focus returns to the opener through `restoreFocus`. The marks reload on `visibilitychange` and on window focus, and open pages learn a mark went out of date. After `pagehide` with `persisted: true` the saving state is cleared and `pageshow` re-initialises; `beforeunload` warns only while something is unsaved; flushed entries are marked sent.
- Parts and asks: a part-level `Ask for change` or `Ask a question` calls `PUT /api/asks/<key>` and is shown on the part with its comment (two lines and Edit); the verdict buttons have equal weight once a verdict exists.
- Port the tests with their titles: from `test/store.test.ts`: "A: a verdict chosen while a comment waits keeps the new verdict and the text"; "B: removing a review while a comment waits never brings it back"; "B': removing while an earlier save is still in flight ends removed"; "C: typing on one item, then another, saves both"; "a failed save is not counted, says why, and Retry saves it"; "Approve all supersedes a failed save, and a save queued before it lands before it"; "a load failure is never 'no marks': the store says it failed and keeps trying"; and "a comment typed before any verdict stays a draft, then saves with the verdict" changed to "a comment typed before any verdict saves as a question with a visible chip". From `test/journeys/core.test.ts`: "races A, B, C: the later verdict wins, a removed review stays removed, two comments both save"; "Simple part: Approve, Ask for change and Ask a question sit side by side; Ask for change opens the comment box". Inert text: one click handler serves every control, and it ignores a `[data-act]` whose event path crosses `.markdown`, `[data-reply]` or `.hidden-raw` (a plain `<a href>` inside still navigates); a plain link in plan text works and an injected control does nothing. New tests: `a_forged_retry_button_sends_nothing` (an element with `data-act="r-approve-again"` and forged `data-ids` sends no request), `a_click_inside_an_inert_zone_never_reaches_a_control` (a real click on a `<button data-act>` inserted in `.markdown` and in a reply leaves the store file byte-identical; `test/journeys/review-controls.test.ts`), `a_503_with_an_unreadable_store_has_no_retry_and_keeps_the_words`, `a_5xx_shows_the_server_sentence`, `a_plan_change_while_typing_saves_the_words_against_the_new_text`, `unsent_words_survive_a_reload` (a stubbed `sessionStorage`; blocked storage does not throw), `the_banner_closes_after_8_seconds_unless_hovered`, `an_empty_request_is_aria_invalid`; a 409 shows the current version and keeps the words; a bulk names its scope; Undo skips a newer mark; a failed entry with words survives a bulk; a lost bulk response reloads and reports `may not have been saved`; a reload of the marks on `visibilitychange` marks an open page's item out of date; over-limit comment: `maxlength`, no Retry for a 4xx, one message once.
- The prototype's 600-line `ReviewStore` is not ported as one class (R5-35): the read side is `MarkView` (`src/model/marks-view.ts`, `T-RV5`), the write side is `SaveQueue` in `src/app/review/outbox.ts` (the queue, op ids, retries, failed entries), and `src/app/review/store.ts` only joins them and exports no `ReviewStore`. The prototype computed `sig` twice in `bulk.ts`; here it is one function.

## Steps

1. Port the tests and write the new ones; they fail.
2. Port and split `reviews.ts` and `review-ui.ts` into the files above.
3. Wire `main.ts` (the store lives in `Ctx`).
4. Run the Done when commands.
5. List in the pull request each mutation and the test it turned red: send no `seen`; ignore `base`; settle away a failed entry with words; fabricate an `outdated` flag; skip the Undo banner on keyboard approve; keep the retry request in a `data-` attribute; let a click inside `.markdown` reach a control.

## Done when

- [ ] `bun run check` exits 0
- [ ] `bun test test/review-store.test.ts test/review-bulk.test.ts` exits 0 and its summary has no `fail`
- [ ] `bun test test/journeys/review-controls.test.ts` exits 0 with Chrome installed
- [ ] `test "$(ls src/app/review/*.ts | wc -l | tr -d ' ')" -ge 5 && wc -l src/app/review/*.ts | awk '$2 != "total" && $1 > 400' | wc -l` prints `0` (the five files of the split exist, and none is over 400 lines; an empty folder fails the first part)
- [ ] `test -s src/app/review/store.ts && grep -q 'SaveQueue' src/app/review/outbox.ts && ! grep -rn 'ReviewStore' src` exits 0 with no output (the split exists and the old name is gone)
- [ ] `bun test test/review-store.test.ts test/review-bulk.test.ts 2>&1 | grep -E '^ *[0-9]+ pass' | awk '{print ($1 >= 8)}'` prints `1` (at least the eight ported titles ran; a run of no test prints nothing)
- [ ] `mise run check` exits 0

## Out of scope

- Pages: the controls are mounted by the issue page, the part pages and the review page (their tasks).
- The receipt.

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
