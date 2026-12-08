# The approval hash contract, version 1

This page is the contract between three readers of one hash: the Rust core (`taskrock check --json` prints it, `taskrock apply --marks` compares it), the review app (`packages/taskrock-review`, which stores it in a mark and recomputes it to detect a version skew), and the owner's receipt (which signs the plan digest). The task `Publish the approval hash contract and its test vectors` lands this page as `docs/approval-hash.md` and the vectors as `crates/taskrock/fixtures/approval-hash/vectors.json`. The reference implementation that made the vectors is `approval-hash-ref.ts` next to this page; nobody ships it, and a reader of the contract trusts the vectors, not that file.

What the owner approves is "this issue, in this part, after this issue, as an owner gate or not". So the hash covers the issue's own text and routing, the part it belongs to, the issue before it in that part and whether it is an owner gate. It does not cover the schedule, the sizes of other issues or any text that is not in the issue.

## 1. The record

The input is one JSON object for each issue, built from the parsed draft with the `plan.toml` defaults already applied. These 13 keys, no more and no fewer (the vectors file lists them in `fields`):

| key | value |
|---|---|
| `key` | the issue key, as written |
| `type` | `Initiative`, `Epic`, `Task`, `Bug` or `Feature` |
| `title` | the title, normalised (section 2) |
| `repo` | the resolved repository `owner/name`, as written |
| `project` | the resolved project URL |
| `parent` | the raw `parent` value or `null` |
| `blocked_by` | the raw `blocked_by` values, an array in file order (an order change is a change) |
| `milestone` | the resolved milestone title (the issue's own, else the plan's) or `null` |
| `routing` | an object with `agent`, `runtime`, `model`, `effort`, `review_agent`, `review_runtime`, `review_model`, `review_effort`, each a string or `null` |
| `sections` | an array of `{ "heading", "body" }` in body order, both normalised; the body is the body after `taskrock-embed` blocks are expanded; text before the first heading is a section whose heading is the empty string, only when it is not blank |
| `part` | the part of the issue (section 3) or `null` |
| `after` | the key of the issue before this one in the same part, or `null` (section 3) |
| `owner_gate` | `true` when `routing.agent` is exactly the string `Owner`, else `false` |

`file` is not in the record: renaming a file is not a change of the issue. A front matter key that a later task adds (`size`, `builds`, a `wave`) is added to the record, in the same pull request that regenerates the vectors, and the app test fails until the TypeScript side lists it too (the test compares its own key list with `fields`). Every hash changes then, and that is the rule: a change of the contract renews every approval.

## 2. Normalised text

Applied to `title`, to each section `heading` and to each section `body`, in this order:

1. Remove one leading U+FEFF.
2. Replace each `\r\n` and each lone `\r` with `\n`.
3. Remove U+0020 and U+0009 from the end of each line.
4. Remove the blank lines at the start and at the end of the text.
5. Join the lines with `\n`. There is no final newline.

Nothing else changes: blank lines between two lines stay, leading spaces stay, tabs inside a line stay, U+00A0 is not whitespace, and no Unicode normalisation (NFC or NFD) is applied. Two spellings of one letter are two texts.

## 3. Part and order

- The document order of the draft is the ascending byte order of the `file` value of each issue (the path relative to the draft folder, with `/` as the separator). `check --json` prints `issues[]` in this order.
- The part of a Task, Bug or Feature is its resolved `milestone`. The part of an Epic or an Initiative is the milestone of the first Task, Bug or Feature below it in document order (any depth, through `parent`) that has one; an Epic with none keeps its own `milestone`; `null` when there is none.
- `after` is the key of the closest earlier issue in document order whose part equals this issue's part, `null` for the first issue of a part and `null` when the part is `null`.

So moving an issue to another part changes that issue and the one that now follows it; moving it inside a part changes the moved issue and the one that followed it. A new issue changes the one after it.

## 4. Canonical JSON

- An object's keys are written in ascending order of their UTF-8 bytes (the order of Unicode code points).
- No whitespace between tokens. `{"a":1}` style: `:` and `,` with nothing around them.
- A string is written in double quotes. `"` is `\"`, `\` is `\\`, U+0008 `\b`, U+0009 `\t`, U+000A `\n`, U+000C `\f`, U+000D `\r`, any other code point below U+0020 is `\u` and four lower-case hex digits. Every other code point, DEL (U+007F), U+2028, U+2029 and the characters outside the Basic Multilingual Plane included, is written as itself in UTF-8. There is no `\/` and no `\uXXXX` for a printable character.
- Only strings, `true`, `false`, `null`, arrays and objects occur. The record holds no number, so there is no rule for one.

The vectors file has a `canonical` list that pins these rules (sorting, escapes, empty containers).

## 5. The hash

`hash = "sha256:" + lower-case hex of SHA-256( UTF-8( "taskrock-approval-1" + "\n" + canonical_json(record) ) )`.

That is 7 + 64 characters. `check --json` prints it as `hash` of each issue; a mark stores it as `hash`; `apply --marks` recomputes it from the draft it is about to apply and compares strings.

## 6. The plan hash and the digest

- `plan.hash` is `sha256:` and the hex of SHA-256 of `"taskrock-plan-1\n"` and the canonical JSON of the object `{ id, repo, project, portfolio, milestone, milestones }`, where `milestones` is an array of `{ title, description }` in file order (`description` is `null` when absent). Later keys (`wave` of a milestone, `story` of the plan) are added to this object the same way the record grows.
- `plan.digest` is `sha256:` and the hex of SHA-256 of `"taskrock-digest-1\n"`, then `plan.hash`, a newline, and for each issue in ascending byte order of its key the line `<key> <hash>` and a newline.

## 7. Who runs what

| reader | what it does with the contract | test |
|---|---|---|
| Rust core, `draft::approval` | computes `hash` for every issue, `plan.hash` and `plan.digest`; `apply --marks` compares each approved mark with it | `crates/taskrock/tests/approval_vectors.rs` reads `fixtures/approval-hash/vectors.json`: normalise, canonical JSON, the plan, and every case (the part, `after`, `owner_gate`, the hash, the digest) |
| Review app, `src/shared/approval-hash.ts` | recomputes the hash of every issue of the `check --json` document and refuses the snapshot with `taskrock and taskrock-review disagree about the hash of <key>` when one differs (a version skew shows as one sentence, not as every mark going stale) | `test/approval-vectors.test.ts` reads the copy `fixtures/approval-hash/vectors.json` and the same cases; `test/workspace.test.ts` fails when the copy differs from the core's file |
| `apply --marks` | `crates/taskrock/tests/apply_marks.rs`: marks built from the vectors' hashes pass the gate; a case that moves an issue makes the marks of the changed issues stale | |

## 8. Examples

The vectors are the examples. Cases: the base draft of six issues in two parts; a one-character edit of a title and of a body; whitespace and line-ending noise that changes nothing; a blank line inside a section (changes); NFC against NFD (two hashes); escapes; a move to another part; a swap inside a part; an owner gate turned off and `owner` against `Owner`; a different `blocked_by` order; a file rename (changes nothing).
