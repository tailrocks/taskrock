+++
key = "T-EMBED"
title = "One embed notation: a `taskrock-embed` block pulls a shared section into a body"
type = "Task"
parent = "E-RULES"
blocked_by = ["T-NEST", "T-CFGCHK", "T-SIZE"]
milestone = "v0.8.0"
agent = "tailrocks-systems-engineer"
runtime = "codex"
model = "gpt-6.1-terra"
effort = "high"
review_agent = "tailrocks-code-reviewer"
review_runtime = "claude"
review_model = "claude-opus-5-5"
review_effort = "high"
+++
## Outcome

A fenced block with the info string `taskrock-embed` in an issue body is replaced, when the draft is read, by one section of a Markdown file, or by a whole schema file, of the folder `_shared` of the draft. `check`, `check --json`, the hash and `apply` all see the expanded body. A block that cannot be resolved is a finding.

## Decisions already made

- The notation: a fenced code block whose opening line is exactly three backticks followed by `taskrock-embed`, and whose closing line is three backticks. It holds one non-blank line with one of two forms. Section form: `<path>#<heading text>`. Whole-file form (owner decision of 2026-12-08, preview design F3): `<path>` with no `#`; the whole file, trimmed of blank lines at both ends, is put in a fenced block whose info string is the language of the extension: `.sql` and `.ch.sql` give `sql`, `.proto` gives `proto`, `.graphql` gives `graphql`, `.toml` gives `toml`, `.json` gives `json`, `.yaml` and `.yml` give `yaml`. The fence is three backticks, or one more than the longest run of backticks inside the file, at least four. Any other extension, and `.md` without a `#`, gets the message `embed path <path> needs #<heading>, or a file with one of the extensions .sql, .proto, .graphql, .toml, .json, .yaml, .yml`. `<path>` is relative to the folder `_shared` of the draft. The heading text is everything after the first `#`. A block inside another fenced block is not an embed.
- New file `crates/taskrock/src/draft/embed.rs` (declared in `draft.rs` as `pub mod embed;`) with `pub fn expand(body: &str, shared: &Path) -> Result<String, Vec<String>>`. It returns every message at once. The messages are:
  - `embed block is not closed`
  - `embed block must hold one line <path>#<heading>`
  - `embed path <path> must be a relative path inside _shared, and with a #heading it must name a .md file`
  - `embed file <path> is not in _shared`
  - `embed file <path> has no heading <text>`
  - `embed file <path> has <n> headings <text>`
  - `embed file <path> has a taskrock-embed block: embeds do not nest`
  - `embed heading in <path> would reach level <n>: the limit is 6`
- Path rule: no `..` component, not absolute; with a `#heading` it ends with `.md`. The file is read after `std::fs::canonicalize` of both the file and `_shared`, and the file must start with the canonical `_shared` (this refuses a symlink that leaves the folder).
- Heading match: lines of the form `#`, up to six, then one space and the text, outside fenced blocks, compared with the text after trimming both. The match is case-sensitive. Exactly one must match.
- The section: the lines after the matching heading up to the next heading of the same or a smaller level (outside fences) or the end of the file, trimmed of blank lines at both ends. A sub-heading of level `n` in it moves to level `n + 2 - L`, where `L` is the level of the matching heading, so every sub-heading ends at level 3 or deeper and cannot start a new `## ` section of the issue. The matching heading line itself is dropped.
- `crates/taskrock/src/draft.rs`: `Draft` gets `pub embed_errors: Vec<(String, String)>`, pairs of the file and the message. `crates/taskrock/src/draft/parse.rs`, function `read`: after `parse_issue`, call `embed::expand(&issue.body, &folder.join("_shared"))`; on `Ok(text)` set `issue.body = text`; on `Err(messages)` push each `(file, message)` to `embed_errors` and keep the body. Update the literals `Draft { plan, issues }` of the tests with `embed_errors: Vec::new()`.
- `crates/taskrock/src/draft/check.rs`: `check` adds `embeds(draft, &mut findings)` (in `check/body.rs`), one finding for each pair, in the file of the issue. The existing rule `bodies` then measures the expanded body against its limit of 60,000 characters; do not add a limit. (The preview design says 65,536, which is GitHub's own limit; the tool's limit is lower so that the marker fits, and it stays.)
- The hash needs no change: `draft::approval::hashes` reads the sections of the body, which are now the expanded text.
- New fixture `crates/taskrock/fixtures/draft-embed/`: `plan.toml`, an Initiative `I1.md`, an Epic `E1.md`, a Task `T1.md` whose `## Decisions already made` section holds the embed block `proto.md#Atlas RPC`, and `_shared/sql/V001__tenant.sql` (`CREATE TABLE tenant (id uuid PRIMARY KEY);`), a second embed block `sql/V001__tenant.sql` in the section `Steps` of `T1.md`, and `_shared/proto.md` with the headings `# Atlas RPC` (a paragraph, then `## Methods` with a list) and `# Other` (a paragraph). Copy bodies and routing from `draft-good`.
- Tests:
  - unit tests in `crates/taskrock/src/draft/embed/tests.rs` (at most 150 lines, else siblings listed in `docs/structure.md`): one match expands and `## Methods` becomes `### Methods`; zero matches; two matches; an unclosed block; two lines in the block; the path `../plan.toml#x`; an absolute path; a missing file; a file that holds an embed block; an embed example inside a longer fence is not expanded; a level-5 matching heading with a level-6 sub-heading is moved to level 3.
  - binary tests in `crates/taskrock/tests/check_embed.rs`: `an_embed_is_expanded_in_the_json` (`check fixtures/draft-embed --json`: the `Decisions already made` section of `T1` holds `### Methods` and no `taskrock-embed`); `an_unresolved_embed_is_a_finding` (a copy in `Scratch` with the heading changed to `Nope`: exit 1, the line `T1.md: embed file proto.md has no heading Nope`); `an_edit_of_the_shared_file_changes_the_hash` (edit `_shared/proto.md`: the `hash` of `T1` changes, the hash of `E1` does not); `a_whole_file_is_fenced_with_its_language` (the `Steps` section of `T1` in the JSON holds a fence ```` ```sql ```` and the line `CREATE TABLE tenant`; a file that contains a line of three backticks gets a four-backtick fence; `notes.txt` gets the extension message); `an_expanded_body_over_the_limit_is_refused` (a shared section of 61,000 characters gives the line that `bodies` prints, `the body has ... characters. The limit is 60000`).
- Docs: `docs/structure.md`, section "A draft": the notation, the folder `_shared`, the module `draft::embed::expand` and the fixture. `CHANGELOG.md`, heading `## 0.8.0`: a bullet.
- Findings: every finding of this task is built with a variant of `Rule` (`crates/taskrock/src/draft/check/rule.rs`, added by the task `check --json`) through the helper `at(issue, rule, message)`: `Rule::Embed` (`embed`). Severity error unless the text says warning. The message texts below do not change.
- Parallel work: other tasks of the initiative run at the same time and edit `draft/check.rs`, `docs/structure.md` and the `CHANGELOG.md` heading. The pull request that merges second rebases and keeps both sides; the layout test must stay green.

## Steps

1. Create the fixture folder.
2. Write the failing tests.
3. Write `embed.rs`.
4. Wire `read`, `Draft.embed_errors` and the finding in `check`.
5. Edit `docs/structure.md` and `CHANGELOG.md`.
6. Run the Done when commands.
7. List in the pull request each mutation and the test it turned red: expand a block inside another fence; skip the canonical path check; keep level 2 for sub-headings.

## Done when

- [ ] `cargo nextest run -p taskrock --locked -E 'binary(check_embed) | test(embed::tests)'` exits 0 and its summary line has `passed` and no `failed`
- [ ] `cargo run --locked --quiet -p taskrock -- check crates/taskrock/fixtures/draft-embed --json | jq -e '[.issues[] | select(.key == "T1") | .sections[] | select(.heading == "Decisions already made") | .body | contains("### Methods") and (contains("taskrock-embed") | not)] == [true]'` exits 0
- [ ] `cargo run --locked --quiet -p taskrock -- check crates/taskrock/fixtures/draft-good --json | diff - crates/taskrock/fixtures/draft-json/expected.json` exits 0 with no output
- [ ] `cargo nextest run -p taskrock --locked -E 'binary(layout)'` exits 0
- [ ] `mise run check` exits 0

## Out of scope

- Other embed notations and nested embeds.
- Embedding a file outside `_shared`.
- A length limit other than the existing one.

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
