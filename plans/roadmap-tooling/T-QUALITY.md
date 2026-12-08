+++
key = "T-QUALITY"
title = "`check` refuses truncated titles, plan-file checks and empty bodies, and warns on a gate with no blockers"
type = "Task"
parent = "E-QUALITY"
blocked_by = ["T-JSON"]
milestone = "v0.7.0"
agent = "tailrocks-systems-engineer"
runtime = "claude"
model = "claude-sonnet-5-5"
effort = "high"
review_agent = "tailrocks-code-reviewer"
review_runtime = "codex"
review_model = "gpt-6.2-sol"
review_effort = "high"
+++
## Outcome

Six rules stop a converter or an agent from shipping issues that cannot be built or that say something the owner cannot see: a title that is cut or is only a code, a Done when box that reads a plan file, a body with nothing a builder can act on, a body that GitHub would refuse for its length, text that the owner's view hides but the builder agent reads, and (as a warning) a task that claims to certify work but waits for nothing. Each is a finding with its own rule id, so a tool can list and filter them.

## Decisions already made

- New file `crates/taskrock/src/draft/check/quality.rs` with `pub(super) fn quality(draft: &Draft, out: &mut Vec<Finding>)`, called from `check` after `titles`. New `Rule` variants (the enum of `draft/check/rule.rs`): `TitleShape` `title-shape`, `DoneWhenPlanFile` `done-when-plan-file`, `EmptyBody` `empty-body`, `HiddenText` `hidden-text`, `BodyTooLong` `body-too-long` (all error) and `GateNeedsBlockers` `gate-needs-blockers` (warning).
- `title-shape`, one finding for each failing test of a title (messages in the file of the issue): the title ends with `...` or `…`: `the title is cut: it ends with an ellipsis`; the title has fewer than 3 words after a leading code token (a first word that matches `^[A-Z0-9][A-Za-z0-9.-]*:?$` and holds a digit or a dot is a code): `the title has no verb phrase: write what is done`; the title starts with the word `In` followed by a path of the form `owner/name` or a repository name in backticks: `the title names the repository and not the work`.
- `done-when-plan-file`: for each box of `## Done when` (the same box rule as `format::problems`), a command in backticks that holds a path that starts with `plans/` or `redesign/`, or any path that ends in `.md` and contains `/plans/`: `Done when box <n> reads the plan file <path>: a builder cannot read it; check the behavior`.
- `empty-body`: an issue of type Task or Bug whose `## Steps` is empty or only `None.`, and whose `## Decisions already made` is empty or only `None.`: `the body has no decisions and no steps: a builder has nothing to act on`. An Owner task (`agent = "Owner"`) is skipped.
- `body-too-long`: the body of an issue, after `taskrock-embed` expansion, has more than 65,536 characters (Unicode scalar values; GitHub refuses a longer body): `the body has <n> characters: GitHub accepts at most 65536`. A body of exactly 65,536 passes.
- `hidden-text` (new file `crates/taskrock/src/draft/check/hidden.rs`, `pub(super) fn hidden_text(draft: &Draft, out: &mut Vec<Finding>)`, called from `check` after `quality`): the human gate approves what the owner sees, and the builder agent reads the raw text, so text that is invisible in the owner's view is an error. The contract is `_spec/hidden-text.md` of this plan, and its vectors file `_spec/hidden-text-vectors.json` is the test of both implementations (the review app reads the copy `test/data/hidden-text-vectors.json`; this task copies the file to `crates/taskrock/tests/data/hidden-text-vectors.json`). Scope: the `title`, the routing strings (`key`, `repo`, `project`, `milestone`, `agent`, `runtime`, `model`, `effort`, `review_agent`, `review_runtime`, `review_model`, `review_effort`) and the `body` after `taskrock-embed` expansion. Three classes, one finding for each class and field, naming the first hit and its line: `invisible-character` (any `Default_Ignorable_Code_Point`, `Cf` or `Cc` character except tab, LF and CR, in any field and inside code too; U+2800 and U+FFFC are in none of the three sets, so they pass with no exception to code; the kind words are `Unicode tag character` for U+E0000 to U+E007F, `bidirectional control`, `zero-width character`, else `invisible character`; no emoji exception: a ZWJ between two emoji is a hit); `html-comment` (body only: `<!--` closed or not, `<!` not followed by `--`, and `<?`, outside fenced blocks and inline code spans, other than the apply marker `<!-- taskrock:<plan id>:<key> -->`; message `hidden text: an HTML comment is not shown to the reader on line <n>: write it as text or delete it`); `link-reference-definition` (body only: a line outside a fenced block that matches `^ {0,3}\[[^\]\n]+\]:[ \t]*\S`, which renders nothing). Raw HTML tags such as `<reason>` are not a finding: the review app shows them as text. The message of the first class reads `hidden text: U+E0041 on line 12 is a Unicode tag character: the reader sees nothing there`. The review app shows a red `hidden text` badge for the same hits, from the same vectors.
- The Unicode data of `invisible-character` is one new dependency, decided here: the `regex` crate pinned in `crates/taskrock/Cargo.toml` as `regex = { version = "=1.13.2", default-features = false, features = ["std", "unicode-gencat", "unicode-bool"] }`. It resolves to `regex-syntax 0.8.12` (generated from Unicode 16.0.0) and `regex-automata 0.4.19`, and nothing else; `cargo deny check licenses bans sources` accepts all three (measured in a scratch build, R5-12). `hidden.rs` holds one `std::sync::LazyLock<regex::Regex>` of exactly the pattern `[\p{Default_Ignorable_Code_Point}\p{Cf}\p{Cc}]`, the same pattern as `INVISIBLE` in `_spec/hidden-text-ref.ts`, and skips tab, LF and CR; the one `expect` on the constant pattern carries `#[expect(clippy::expect_used, reason = "the pattern is a constant")]`. Rust's `char` has `is_control` (`Cc`) and no method for the other two sets, so there is no second source and no generated table. Measured: the pattern matches 4,271 code points in the crate, the same set that Bun 1.4.5 (`\p{...}` in a `u` regex) gives, so a Unicode-version difference at a code point of the vectors cannot arise; a later crate version may add code points that the vectors do not list, and that is not a contract change (`_spec/hidden-text.md` 2.1).
- `gate-needs-blockers` (warning): a Task whose title holds the whole word `complete`, `verified`, `final` or `certified` (case-insensitive) and that has an empty `blocked_by`, in a draft that has at least one other issue: `<key> claims "<word>" but waits for nothing: add blockers on the work it certifies`.
- Warnings do not change the exit code of `check` (it exits 1 only for an error; the task `check --json` made `check` and `apply` count errors only through `draft::check::require_clean`), and `check` prints them as `<file>: warning: <message>`.
- Tests, binary, in `crates/taskrock/tests/check_quality.rs`, drafts in a `Scratch` folder (copy bodies and routing from `fixtures/draft-good`): for each rule a failing and a passing case (a title that ends with three dots; a title `Owner task`; a title `F0.1: Add the table` passes; a title `In ChainArgos/platform`; a Done when box with `grep -c x redesign/plans/07.md`; a box with `grep -c x docs/design.md` passes; a Task with no steps and no decisions; an Owner task with none passes; a task titled `Platform complete and verified` with no blockers gives a warning and exit 0). Hidden text, in the same file: `check_flags_tag_characters` (a body with U+E0041 and U+E0042: exit 1, one finding with the rule `hidden-text` naming U+E0041 and its line); `check_flags_bidi_controls` (U+202E in a title and in a body, and U+2066); `check_flags_zero_width_characters` (U+200B, U+2060 and U+FEFF in the middle of a word; a ZWJ U+200D between two emoji is also flagged: the owner cannot see it either); `check_flags_html_comments_except_the_marker` (`<!-- do x -->` flagged; `<!-- taskrock:demo:T01 -->` on the last line passes; the same comment inside a fenced block passes); `hidden_text_vectors` (reads `tests/data/hidden-text-vectors.json`, builds a draft with each row's `text` in its `field`, and asserts the findings equal the row's `hits` in class, `what` and line: this is the test that keeps the review app and `check` equal); `check_flags_a_body_over_65536_characters` (65,536 passes, 65,537 gives one `body-too-long` finding; the count is of characters, not bytes).
- Docs: `docs/structure.md` (`draft` row names `draft::check::quality::quality`, `draft::check::hidden::hidden_text` and the six ids), `CHANGELOG.md` heading `## 0.7.0`.

## Steps

1. Write the failing tests.
2. Add the `regex` dependency, the six `Rule` variants, `quality.rs` and `hidden.rs`; call them from `check`.
3. Print warnings with the `warning:` prefix.
4. Edit the docs and `CHANGELOG.md`; run the Done when commands.
5. List in the pull request each mutation and the test it turned red: count an ellipsis in the middle of a title; flag `docs/` paths; skip Owner tasks wrongly; exit 1 on a warning; skip the tag range; flag the apply marker; flag a comment inside a code fence; ignore an unclosed comment; keep an emoji exemption for a ZWJ; skip the title; count bytes and not characters for `body-too-long`; drop `\p{Cf}` from the pattern (the rows of U+0600 and U+110BD turn red); add U+2800 and U+FFFC to an exception list (a row of the named non-flags stays green, so the list is dead code: do not add it).

## Done when

- [ ] `cargo nextest run -p taskrock --locked -E 'binary(check_quality)'` exits 0 and its summary line has no `failed`
- [ ] `cargo nextest run -p taskrock --locked -E 'test(check_flags_tag_characters) | test(check_flags_bidi_controls) | test(check_flags_zero_width_characters) | test(check_flags_html_comments_except_the_marker) | test(hidden_text_vectors) | test(check_flags_a_body_over_65536_characters)'` exits 0 and its summary line has `6 tests run`
- [ ] `cargo run --locked --quiet -p taskrock -- check crates/taskrock/fixtures/draft-good` prints `OK 4 issues` and exits 0
- [ ] `grep -c '^regex = { version = "=1.13.2", default-features = false, features = \["std", "unicode-gencat", "unicode-bool"\] }$' crates/taskrock/Cargo.toml` prints `1`, and `cargo deny check licenses bans sources` exits 0
- [ ] `mise run check` exits 0

## Out of scope

- Judging the quality of prose: no rule here reads meaning, only the shapes above.
- A rule for raw HTML tags outside code (`<reason>`): the review app renders them as text, so nothing is hidden from the owner.
- Fixing the ChainArgos titles (the conversion task does).
