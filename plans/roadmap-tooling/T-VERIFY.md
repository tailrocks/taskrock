+++
key = "T-VERIFY"
title = "`apply --verify`: read back what exists and print each drift from the draft (optional)"
type = "Task"
parent = "E-RULES"
blocked_by = ["T-JOURNAL", "T-SIZE"]
milestone = "v0.8.0"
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

`taskrock apply <draft> --verify` makes no write. It reads every issue of the draft that exists on GitHub and prints `drift <key> <what>` for each value that is not what the draft says: the parent, the milestone, the type, a routing field, the `Size` field and a blocker. It exits 0 when nothing drifted and 1 when something did. It gives a half-written issue (a creation that GitHub answered with an error after it wrote the issue) and an issue that someone edited after the apply a name, and it gives the owner's approval a meaning after the run. It also reads who wrote each issue: `drift <key> author <login>` for an issue that holds a draft key's marker and was written by neither the authenticated login nor an `adopt_authors` login, and `unplanned <url> by <login>` for an item of the plan's project, or an open issue of a repository of the draft, that holds no marker of any key of the draft (round 6, F14: this is the read that shows an issue that came by another path than the apply workflow or the protected issue writer; the agents' Apps keep Issues read only). The first apply of a roadmap does not wait for this task, but the ChainArgos plan's `Protected issue writer` (N4.81) runs it after the first apply and reads its output.

## Decisions already made

- Why this is only optional: `apply` creates issues once and never updates one, so a draft edit after the apply is not applied (the confirm step says so). `--verify` is the read-back that says where GitHub and the draft disagree; it does not repair anything.
- `crates/taskrock/src/apply/verify.rs` (declared `mod verify;`, tests in `apply/verify/tests.rs`): `pub(super) fn verify(gh: &dyn Gh, draft: &Draft, found: &BTreeMap<String, Created>, fields: &FieldIds) -> Result<Vec<String>, Error>` returns the drift lines in file order. For each found issue it reads `GET repos/<owner>/<repo>/issues/<number>` (type, milestone, parent through `sub_issues_summary`'s parent link as `links.rs` already reads it), the field values of its owner (the per-owner ids of `apply/fields.rs`) and the blockers (`dependencies/blocked_by`, the listing that `blockers.rs` reads), and compares them with the draft. Lines: `drift <key> parent`, `drift <key> milestone`, `drift <key> type`, `drift <key> field <Agent|Model|Effort|Size|...>`, `drift <key> blocker <key or link>` (missing), `drift <key> extra blocker <number>`, `drift <key> author <login>` and `unplanned <url> by <login>` (the second reads the project's items and the open issues of the draft's repositories once, and lists those whose body has no `taskrock:` marker line of this plan). It runs inside `preflight`'s reads (`existing::find_existing` and `links::resolve` already give `found`), after the marks gate and before any write, and `--verify` stops after printing: `Command::Apply` gets `ApplyArgs.verify: bool` (`conflicts_with = "max_create"`).
- Tests, `crates/taskrock/tests/apply_verify.rs` with `FakeGh`: `a_matching_issue_has_no_drift`; `a_changed_milestone_is_drift` (`drift T01 milestone`); `a_missing_blocker_is_drift`; `an_extra_blocker_is_drift`; `a_wrong_size_is_drift`; `verify_makes_no_write` (`FakeGh::calls()` holds no `POST`, `PATCH`, `PUT` or `DELETE`); `verify_exits_1_on_drift` (binary test through `taskrock::run`: `report()` code 1); `a_foreign_author_is_drift` (a marker issue by a login that is not the identity and not in `adopt_authors`: `drift T01 author mallory`); `an_issue_with_no_marker_is_unplanned` (an open issue by another login with no marker: `unplanned <url> by <login>`, and an issue of the plan's own marker is not listed).
- Docs: `docs/setup.md` (`apply`, the flag), `README.md`, `docs/structure.md` (child `verify`), `CHANGELOG.md` heading `## 0.8.0`: a bullet.

## Steps

1. Write the failing tests.
2. Add `verify.rs` and the flag.
3. Add its call to `apply::preflight` and the stop after printing.
4. Edit the docs and `CHANGELOG.md`.
5. Run the Done when commands.
6. List in the pull request each mutation and the test it turned red: ignore the milestone; skip the blockers; write while verifying; list only issues that hold a marker; accept any author.

## Done when

- [ ] `cargo nextest run -p taskrock --locked -E 'binary(apply_verify)'` exits 0 and its summary line has `9 tests run` and no `failed`
- [ ] `cargo run --locked --quiet -p taskrock -- apply --help | grep -q -- '--verify'` exits 0
- [ ] `cargo nextest run -p taskrock --locked -E 'binary(layout)'` exits 0
- [ ] `mise run check` exits 0

## Out of scope

- Repairing a drift: `apply` never updates an issue that exists.
- Reading project items (the Status and the project fields are not part of the draft's approval).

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
