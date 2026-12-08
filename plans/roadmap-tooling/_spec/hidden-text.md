# The hidden-text contract, version 1

This page is the contract between two readers of one question: "does this text hold something the owner cannot see on the review page, that a builder agent reads?" The Rust core answers it in the rule `hidden-text` of `taskrock check` (task `T-QUALITY`). The review app answers it with its red `Hidden text` badge and with `revealHidden` (tasks `T-RV3` and `T-RV7`). Both must give the same hits for the same text. The vectors file `hidden-text-vectors.json` is the test both read; `hidden-text-ref.ts` is the reference scanner that the vectors were checked against.

A change of one rule is a change of this page, of the reference scanner and of the vectors, in one pull request. A changed row changes both implementations.

## 1. Scope

The scan reads, for each issue, these fields: `title`; the routing strings `key`, `repo`, `project`, `milestone`, `agent`, `runtime`, `model`, `effort`, `review_agent`, `review_runtime`, `review_model`, `review_effort`; and `body` (after `taskrock-embed` expansion; in the app, every section heading and every section body). Only `body` is Markdown. Every other field is plain text that every surface shows literally, so only class 1 applies to it: a comment or a definition in a title is visible text.

## 2. Classes

One finding for each class and field. It names the first hit: the code point or the opener, and its line (1-based; a line break is LF, CRLF or a lone CR; a field of one line has line 1). The findings of one field come in the order of the classes below. A hit is `{ class, what, line }`.

### 2.1 `invisible-character`

Any code point in the union of three Unicode sets: the property `Default_Ignorable_Code_Point`, the general category `Cf` and the general category `Cc`, except tab (U+0009), LF and CR. In regular-expression form the set is `[\p{Default_Ignorable_Code_Point}\p{Cf}\p{Cc}]` (a `u` regular expression in JavaScript, the same pattern in the Rust `regex` crate). U+2800 and U+FFFC are in none of the three sets, so they are never flagged and need no exception in code (section 3). The rule applies in every field, inside fenced blocks and inside code spans: an invisible character in code is still invisible.

`what` is `U+XXXX <kind>` (hex in capitals, at least four digits). The kind is the first line that fits:

| code points | kind |
|---|---|
| U+E0000 to U+E007F | `Unicode tag character` |
| U+202A to U+202E, U+2066 to U+2069, U+200E, U+200F, U+061C | `bidirectional control` |
| U+200B to U+200D, U+2060, U+FEFF | `zero-width character` |
| anything else | `invisible character` |

There is no emoji exception: a ZWJ (U+200D) between two emoji is a hit, and so is U+FE0F after a symbol. The two real plans (`test/data/review.next.json`, `test/data/taskrock-review.json`) hold no such character, so the rule has no false positive there. Every implementation takes the three sets from one named source and none keeps its own list: the reference scanner and the review app use the `\p{...}` classes of the JavaScript engine, and the Rust core uses the `regex` crate pinned in `T-QUALITY` (`regex-syntax` 0.8.12, Unicode 16.0.0), because Rust's `char` has `is_control` (`Cc`) and no method for the other two sets. The two sources give the same 4,271 code points today (measured against Bun 1.4.5). A code point that a later Unicode version adds to a set, and that no vector row lists, is not a contract difference; a code point that a row lists must be in the set of every implementation, and the rows of U+0600 and U+110BD (`Cf`, not default-ignorable) make a dropped `Cf` class fail.

### 2.2 `html-comment` (body only)

Text that Markdown drops from the rendered page, with the opener as `what`:

- `<!--`, closed or not. An unclosed one runs to the end of the text.
- `<!` not followed by `--`: `<!DOCTYPE`, `<![CDATA[`, `<!x>`. `what` is `<!`.
- `<?`: a processing instruction. `what` is `<?`.

Not a hit: the apply marker `<!-- taskrock:<plan id>:<key> -->` (both parts match `[A-Za-z0-9._-]+`, one space after `<!--` and before `-->`); an opener inside a fenced block; an opener inside an inline code span; an opener after a backslash (`\<!--` renders as text).

Code, exactly as the reference reads it:

- A fenced block starts at a line of up to 3 spaces and then 3 or more backticks or tildes (a backtick fence has no backtick in its info string). It ends at a line of up to 3 spaces, at least as many of the same character and only spaces or tabs. An unclosed fence runs to the end.
- Outside fences, a block is a run of lines with no blank line. In a block, a run of N backticks opens a code span that closes at the next run of exactly N backticks in the same block. With no such run the backticks are literal text. A backslash before an ASCII punctuation character skips both.
- An indented code block (4 spaces) is not recognised: a comment in it is a hit (the conservative side).

Raw HTML tags are not hits and are not part of this class: `<script>`, `<style>`, `<template>`, `<reason>` and `Option<KratosSession>` are text to the owner, because the review app renders raw HTML as literal text (task `T-RV3`). A tag with an attribute (`<span title="x">`) is the same. A plan that uses `<reason>` outside code is not an error.

### 2.3 `link-reference-definition` (body only)

A line outside a fenced block that matches `^ {0,3}\[[^\]\n]+\]:[ \t]*\S`. It renders nothing. `what` is the label in brackets and a colon, such as `[//]:`. A footnote-style `[^1]: x` matches. A definition may not interrupt a paragraph in CommonMark; the scan flags it anyway (the conservative side).

## 3. Not flagged on purpose

U+2800 (Braille blank) and U+FFFC (object replacement) show a glyph box in common fonts, and they belong to none of the three sets (rows `clean-braille-blank` and `clean-object-replacement`). Tab, LF and CR are layout. U+0301 (combining acute) is a letter part. `Café`, `→` and `⚠` with no variation selector are clean. Raw HTML tags (2.2). A comment or a definition in a plain-text field.

## 4. Vectors

`hidden-text-vectors.json`: `{ class_order, fields, rows }`, each row `{ name, field, text, hits }`. The file is ASCII only: every character above U+007E is a `\uXXXX` escape (a non-BMP character is a surrogate pair), so an invisible character is readable in a diff. A row is one input and the hits it must give, in `class_order`. The rows cover: the 16 probes of the round-4 data review (D-01), every invisible-character probe of B4-03, every construct of B4-02, the titles of B4-04 and D-02 and the milestone and routing fields, the exact backtick sentence of `T-QUALITY` (no hit; with a U+200B inside the same span: one), ZWJ between emoji, the apply marker, comments in fences, code spans and escapes, line numbers (LF, CRLF, lone CR), definitions and the clean markers.

The review app reads the copy `test/data/hidden-text-vectors.json`; the Rust test reads `crates/taskrock/tests/data/hidden-text-vectors.json` (the task `T-QUALITY` copies it). `bun hidden-text-ref.ts --check` fails when the file differs from the reference; `bun test plans/roadmap-tooling/_spec` runs the scanner on every row.

## 5. Other limits

`body-too-long` is a different rule (`T-QUALITY`): a body over 65,536 characters after expansion is an error, because GitHub refuses it. It has no vector here.
