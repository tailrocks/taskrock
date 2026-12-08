+++
key = "T-RISKS"
title = "The Initiative template gets a `Risks` section"
type = "Task"
parent = "E-QUALITY"
blocked_by = ["T-JSON", "T-OWNERS", "T-SIZE"]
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

`Risks` is a required section of an Initiative: the built-in format, `taskrock template Initiative`, the fixtures and the docs have it. A tool that draws an executive view from a draft reads the headline from `Outcome`, the problem from `Why`, and the risks from this section.

## Decisions already made

- `crates/taskrock/src/config.rs`, `default()`: the Initiative `file` and `build` lists become `Outcome`, `Why`, `Risks`, `Not yet specified`, `Out of scope`, `Done when`. `Risks` is a bullet list; one bullet is one risk, written as the risk, then what the plan does about it. A plan with no risk writes `None.` and the reason. The section is required like the others (`format::problems`: missing or empty is a finding).
- Update every place that lists the Initiative sections: `crates/taskrock/fixtures/config-good.toml`, `config-sandbox.toml` and `config-bad.toml` (keep `config-bad.toml` bad for the reason its test names), `fixtures/draft-good/I1.md`, `fixtures/draft-portfolio/I1.md`, the Initiative bodies in `tests/sandbox_apply.rs`, `draft/check/tests.rs` and the body that `taskrock template Initiative` prints. `docs/setup.md` line for Initiative (the section table and the example config).
- Regenerate `crates/taskrock/fixtures/draft-json/expected.json` (and `expected-bad.json` when it changes).
- Tests: a draft whose Initiative has no `## Risks` gets the finding `the section ## Risks is missing` (rule `section`); an empty `## Risks` gets `is empty. Write None. and the reason`; `taskrock template Initiative` prints `## Risks` between `## Why` and `## Not yet specified` (a binary test); the sections of an Epic and a Task do not change.
- `CHANGELOG.md`, heading `## 0.7.0` (add it above `## 0.6.0` when missing): a bullet that says the change is breaking for drafts: add `## Risks` (or `None.` and the reason) to each Initiative. The organization configs of `tailrocks` and `ChainArgos` list their Initiative sections too: the owner task `Add the milestones and the Risks section to the organization configs` updates them.

## Steps

1. Write the failing tests.
2. Change `default()` and every list named above.
3. Regenerate the contract files.
4. Edit `docs/setup.md` and `CHANGELOG.md`; run the Done when commands.
5. List in the pull request each mutation and the test it turned red: put `Risks` in `build` only; accept an empty section.

## Done when

- [ ] `cargo run --locked --quiet -p taskrock -- template Initiative | grep -c '^## Risks'` prints `1`
- [ ] `cargo run --locked --quiet -p taskrock -- check crates/taskrock/fixtures/draft-good` prints `OK 4 issues` and exits 0
- [ ] `cargo run --locked --quiet -p taskrock -- check crates/taskrock/fixtures/draft-good --json | diff - crates/taskrock/fixtures/draft-json/expected.json` exits 0 with no output
- [ ] `mise run check` exits 0

## Out of scope

- The organization configs on GitHub (an owner task).
- Reading `Risks` in any tool (the review package does).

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
