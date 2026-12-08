# The approval hash contract, version 1

This page is the contract between three readers of one hash: the Rust core (`taskrock check --json` prints it, `taskrock apply --marks` compares it), the review app (`packages/taskrock-review`, which stores it in a mark and recomputes it to detect a version skew), and the owner's receipt (which signs the plan digest). The task `Publish the approval hash contract and its test vectors` lands this page as `docs/approval-hash.md` and the vectors as `crates/taskrock/fixtures/approval-hash/vectors.json`. The reference implementation that made the vectors is `approval-hash-ref.ts` next to this page; nobody ships it, and a reader of the contract trusts the vectors, not that file.

What the owner approves is "this issue, in this part (wave), after this issue, as an owner gate or not". So the hash covers the issue's own text and routing, the wave it belongs to, the issue before it in that wave and whether it is an owner gate. It does not cover the schedule, the sizes of other issues or any text that is not in the issue.

The hash is defined only for a structurally valid draft (section 7). For an invalid one every hash, `plan.hash` and `plan.digest` is `null`.

## 1. The record

The input is one JSON object for each issue, built from the parsed draft with the `plan.toml` defaults already applied. These 13 keys are always present (the vectors file lists them in `fields`), plus the optional keys below while their value is present:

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
| `part` | the part of the issue (section 3): its wave (its own `wave` key, else the wave of its milestone) as a decimal string such as `"3"`, or `null` |
| `after` | the key of the issue before this one in the same part, or `null` (section 3) |
| `owner_gate` | `true` when `routing.agent` is exactly the string `Owner`, else `false` |

`file` is not in the record: renaming a file is not a change of the issue. `milestone` is the milestone title, hashed as its own value: two plans may share a title, and the title is not the part. The issue's own `wave` key is not in the record either, whatever its value: it reaches the hash only through `part`, so an issue whose `wave` key gives the part its milestone's wave gave has the hash it had (the vectors case `issue-wave-equals-milestone-wave`).

**How the record grows.** The optional keys of algorithm `taskrock-approval-1` are a closed set, listed in the vectors file as `optional_issue_keys` and `optional_plan_keys`:

| key | where | present when |
|---|---|---|
| `size` | issue record | the issue has a size (a string: `XS`, `S`, `M`, `L`, `XL`) |
| `builds` | issue record | the issue has at least one entry (an array of strings in file order) |
| `story` | plan identity (section 6) | `_shared/story.md` exists (the hash of its text) |
| `wave` | each element of `milestones` in the plan identity | the milestone has a wave (written as a decimal string, because the canonical JSON has no number) |

A key whose value is absent (`null`, an empty array, no file) is **omitted** from the record, never written as `null`. So a draft that does not use a key keeps every hash it had. A key in this table that is present is hashed like any other. Any key outside the table, and any change of how a key is hashed, is a new algorithm id (`taskrock-approval-2`) and renews every approval and the receipt; the release notes say so. `check --json` prints the ids in use as `plan.algorithms` (`{ "approval": "taskrock-approval-1", "plan": "taskrock-plan-1", "digest": "taskrock-digest-1" }`), and a reader that finds an id it does not know says once "taskrock and taskrock-review use different hash algorithms" instead of reporting a hash that disagrees for each issue.

## 2. Normalised text

Applied to `title`, to each section `heading` and to each section `body`, in this order:

0. A text that holds a lone surrogate (a UTF-16 code unit from U+D800 to U+DFFF that is not half of a pair) is an error in every implementation: it is not hashed and it is not replaced by U+FFFD. Rust text cannot hold one (the draft parser refuses it as a parse fault); an implementation with UTF-16 strings must check and throw. The vectors file lists the inputs that must be rejected as `input_units` with `"reject": true`.
1. Remove one leading U+FEFF.
2. Replace each `\r\n` and each lone `\r` with `\n`.
3. Remove the blank lines at the start and at the end of the text. A line is blank when it holds only U+0020 and U+0009.
4. A blank line in the middle becomes an empty line. For every other line except the last: when it ends with two or more U+0020 (a Markdown hard break) keep it as it is, else remove the U+0020 and U+0009 at its end. For the last line, remove the U+0020 and U+0009 at its end.
5. Join the lines with `\n`. There is no final newline.

Nothing else changes: blank lines between two lines stay, leading spaces stay, tabs inside a line stay, U+00A0 is not whitespace, and no Unicode normalisation (NFC or NFD) is applied. Two spellings of one letter are two texts.

## 3. Part and order

- The document order of the draft is the ascending byte order of the `file` value of each issue (the path relative to the draft folder, with `/` as the separator; `plan-03-x/b.md` is before `plan-03/a.md` because `-` is U+002D and `/` is U+002F). `check --json` prints `issues[]` in this order. **A consumer must sort by the bytes of `file` itself before it derives `after`**, whatever order its own data has (the review app's logical order of parents first is not the document order): the vectors hand some cases over in another order and expect the document order. A consumer that has no `file` cannot compute the hash and takes it from `check --json`.
- The **wave of an issue** is the value of its own `wave` front matter key (an integer from 0 up) when it has one, else the `wave` of its resolved `milestone` in `plan.toml`; it has none when neither is set. The own key wins over the milestone, so one milestone title can hold issues of several waves. The wave is written as a decimal string, and wave 0 is a wave (`"0"`, never `null`). `check --json` prints it for every issue as `wave` (an integer or `null`), so a consumer that recomputes the hash reads the wave of an issue from the document and does not look at `plan.toml`.
- The part of a Task, Bug or Feature is its wave. The part of an Epic or an Initiative is the wave of the first Task, Bug or Feature below it in document order (any depth, through `parent`) that has a wave; an Epic or Initiative with no such task uses its own wave (so a container's `wave` never moves it away from its tasks); `null` when there is none. A draft without any wave has part `null` and `after` `null` for every issue. The owner approves waves, and several milestones (and several plans) may share one wave: a part is a wave, never a milestone title.
- `after` is the key of the closest earlier issue in document order whose part equals this issue's part, `null` for the first issue of a part and `null` when the part is `null`. It crosses plan folders: the first issue of one plan can follow the last issue of another in the same wave.

So moving an issue to another part changes that issue and the one that now follows it; moving it inside a part changes the moved issue and the one that followed it. A new issue changes the one after it. Changing the `wave` of a milestone changes `plan.hash` and every issue whose part moves. Changing the `wave` key of an issue changes the hash of that issue and of the issues around it as above, and does not change `plan.hash`, because the plan identity holds the waves of the milestones only. A draft that gives each task its `wave` and its milestones none has the issue hashes of a draft whose milestones carry those waves, and a different `plan.hash` and digest.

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

- `plan.hash` is `sha256:` and the hex of SHA-256 of `"taskrock-plan-1\n"` and the canonical JSON of the object `{ id, repo, project, portfolio, milestone, milestones }`, where `milestones` is an array of `{ title, description }` in file order (`description` is `null` when absent). The optional keys of section 1 join it only while present: `story` in the plan object and `wave` (a decimal string) in each milestone object.
- `plan.digest` is `sha256:` and the hex of SHA-256 of `"taskrock-digest-1\n"`, then `plan.hash`, a newline, and for each issue in ascending byte order of its key the line `<key> <hash>` and a newline.

## 7. A draft that is not valid

When any finding of the rules `duplicate-key`, `parent` (a `parent` that is neither a key of the draft nor an issue link), `parent-cycle` (the parents form a cycle) or `parse` (a file that did not parse) exists, the part and the order are not defined: two issues share a key, a walk through `parent` does not end, or an issue is missing. Then `check --json` prints `null` for `hash` of every issue, for `plan.hash` and for `plan.digest`, and `ok` is `false`. The hash is computed only after these rules pass, and every walk through `parent` keeps a visited set. A reader that gets `ok: false` verifies no hash. The vectors have one case for each of the three structural rules; each expects `expected`, `plan_hash` and `digest` to be `null` and lists the faults.

## 8. Who runs what

| reader | what it does with the contract | test |
|---|---|---|
| Rust core, `draft::approval` | computes `hash` for every issue, `plan.hash` and `plan.digest`; `apply --marks` compares each approved mark with it | `crates/taskrock/tests/approval_vectors.rs` reads `fixtures/approval-hash/vectors.json`: normalise, canonical JSON, the plan, and every case (the part, `after`, `owner_gate`, the hash, the digest) |
| Review app, `test/oracle/approval-hash.ts` | a test oracle, not production code: recomputes the hash of every issue of a `check --json` document (sorted by the bytes of `file`) and of the vectors; the app itself takes every hash from `check --json`, says "taskrock and taskrock-review use different hash algorithms" once when `plan.algorithms` names an id it does not know, and verifies nothing when `ok` is false | `test/approval-vectors.test.ts` reads `crates/taskrock/fixtures/approval-hash/vectors.json` by path (there is no copy) and the same cases |
| `apply --marks` | `crates/taskrock/tests/apply_marks.rs`: marks built from the vectors' hashes pass the gate; a case that moves an issue makes the marks of the changed issues stale | |

## 9. Examples

The vectors are the examples (`jq '.cases | length' approval-hash-vectors.json` gives their number). Cases: the base draft of six issues in two waves; a one-character edit of a title and of a body; whitespace and line-ending noise that changes nothing; a blank line inside a section and a hard break (change); NFC against NFD (two hashes); escapes; a move to another part; a swap inside a part; an owner gate turned off and `owner` against `Owner`; a different `blocked_by` order; a file rename (changes nothing); a parent that is an issue link; the same issues handed over in another order (document order wins); `plan-03-x/b.md` before `plan-03/a.md`; two plans in one wave; two milestones in one wave; a plan without waves; an issue `wave` that equals its milestone's, that beats it, that is a container's fallback or that yields to its tasks, and wave 0; `size`, `builds` and `story` present (each changes only what it should); a parent cycle, a duplicate key and a dangling parent (every hash `null`). The cases whose `uses` names `size`, `story` or `builds` need the task that adds that key; the Rust test lists them as pending until it lands.
