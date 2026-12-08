+++
key = "T-RV13"
title = "The agent's reply under an owner's question"
type = "Task"
parent = "E-REVIEW"
blocked_by = ["T-RV7"]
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

When the owner asks a question or asks for a change, the agent that edits the draft can answer in one field, and the answer shows under the question on the issue page and on the review page. The owner sees at once which questions are answered and which are still open.

## Decisions already made

- Package root: `packages/taskrock-review/` of `tailrocks/taskrock`. Every relative path below is relative to it and every command runs in it. `taskrock` means the binary of this checkout: run `cargo build --locked -p taskrock` once at the repository root and put `<repository root>/target/debug` first on `PATH`. The tests find the binary through `test/helpers/taskrock.ts`, and the environment variable `TASKROCK_BIN` overrides its path.
- The agent writes replies in `<draft>/.review/replies.json`, a file the app only reads (the marks file keeps one writer, the server, and the agent never writes it): `{"schema": 1, "replies": {"<key>": {"to": <updated of the mark or ask the reply answers>, "text": "<Markdown, at most 5,000 characters>", "at": "<UTC ISO 8601>"}}}`. The skill's step for an edit after a question writes it. The server watches the file with the same watcher as the draft, parses it with zod (`src/shared/replies-schema.ts`), and a file that does not parse is shown as one banner line `replies.json is invalid: <first issue>` and ignored.
- The app has no write route for replies: the prototype's `PUT /api/replies/<id>` and the reply stored in a mark are deleted, so the channel of the agent is the file and the channel of the browser is the marks API, and a reply cannot be forged by a request with a forged `Origin`. `replies.json` is the only home of `reply` (the marks file has no `reply` key and the core ignores one). A `text` or `by` that is blank by the rule of `T-RV6` is dropped when the file is read.
- `GET /api/replies` answers the replies. A reply belongs to a question when its `to` equals the `updated` of that mark or ask; a reply to an older version of the question is shown as `Answered an earlier question` below the current one, never as its answer. A reply is display only: it never changes a mark, a count or the gate.
- The reply renders with `renderMarkdown`, the one sanitiser of `T-RV3` (raw HTML as text, an attribute allowlist), inside a container with `data-reply`, which is an inert zone: a click on an element of the reply never reaches a control, and a reply that holds `<button data-act="...">` shows it as text. A reply is scanned by the hidden-text rules of `_spec/hidden-text.md` and the badge shows when it has a hit. The state chip of a question becomes `Question asked` or `Answered` (a word and an icon); `Answered` does not close it: only the owner's new verdict does. The review page has the filter `?status=question` and a count `<n> questions, <m> answered`; the readiness panel still counts every open ask.
- Tests: `test/replies.test.ts` (parse; a bad file is a banner and no crash; a reply with the right `to` answers; `an_old_reply_is_shown_as_stale` (a reply whose `to` is not the `updated` of the current question is shown as `Answered an earlier question` and never as the answer); a blank reply is dropped; the server has no `PUT` route for a reply (a `PUT /api/replies/T01` is 404); a reply never changes `facts`); `test/reply-view.test.ts` (`happy-dom`: the reply renders sanitised with no script, no `data-*`, no `class` and no `title` attribute; a reply with an injected `data-act` button does nothing when clicked; the chip says `Answered`); journey `test/journeys/reply.test.ts` (write the file in a copy of the fixture, the page shows it without a reload; axe smoke check).

## Steps

1. Write the tests.
2. Write the schema, the watcher read, the route and the views.
3. Run the Done when commands.
4. List in the pull request each mutation and the test it turned red: count an answered question as closed; render the reply unsanitised; apply a reply to a newer question.

## Done when

- [ ] `bun run check` exits 0
- [ ] `bun test test/replies.test.ts test/reply-view.test.ts` exits 0 and its summary has no `fail`
- [ ] `bun test test/journeys/reply.test.ts` exits 0 with Chrome installed
- [ ] `mise run check` exits 0

## Out of scope

- The skill text that tells an agent to write replies (the skill task).
- A conversation thread: one reply for each question.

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
