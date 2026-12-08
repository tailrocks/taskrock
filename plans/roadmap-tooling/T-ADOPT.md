+++
key = "T-ADOPT"
title = "`apply` adopts only issues it can prove are its own, and runs one owner at a time"
type = "Task"
parent = "E-REVIEW"
blocked_by = ["T-RESUME", "T-JOURNAL", "T-MARKS", "T-OWNERS", "T-RECEIPT"]
milestone = "v0.7.0"
agent = "tailrocks-systems-engineer"
runtime = "claude"
model = "claude-sonnet-5-5"
effort = "high"
review_agent = "tailrocks-security-reviewer"
review_runtime = "codex"
review_model = "gpt-6.2-sol"
review_effort = "high"
+++
## Outcome

A rerun of `taskrock apply` adopts an existing issue that holds the marker of a key only when the journal of the run lists that key at that address, or when the author of the issue is the authenticated login or a login that the issue's owner named in `adopt_authors` of its `[apply]` config. Any other issue that holds the marker is a refusal (`Error::Refused`, exit 3) that names its address, and a key found on two issues is a refusal too. An adopted issue that the journal does not list is gated by the marks like a new one. `--adopt-from` does not exist. `taskrock apply --only-owner <owner>` creates and links only the issues of one owner, so that one installation token per organization is enough: the blocker of another owner comes from the journal, and an edge whose blocker is not created yet is deferred and linked by a later pass.

## Decisions already made

- Why: the marker is text that anyone who can open an issue in the repository can write. The caller-typed `--adopt-from` of the task `apply resumes only from markers it wrote` lets the caller name any author. The journal is only as trustworthy as the process that supplies it. A planted journal line ("key K is at address U", with a forged numeric `id`) would make `apply` adopt an issue that the planter chose and then link edges to arbitrary issues, so the journal never comes from the agent's commit (round 6, F8): the workflow `taskrock-apply` refuses a commit that carries one, starts the first apply from none, and on a rerun reads the journal only from the artifact `apply-state` of an earlier run of that workflow on `main` (task `The apply workflow`). `adopt_authors` sits in the organization config that the ruleset of `Protect the organization config and the apply gate` locks. So neither is chosen by the process that runs `apply`, as long as `apply` runs in that workflow. The token of the workflow is a GitHub App, not a user, so the author test must also accept the App that wrote the issues in an earlier run.
- `[apply]` table (`crates/taskrock/src/config/`, added by the task `apply --marks` verifies a signed receipt): a new optional key `adopt_authors`, an array of GitHub logins (`^[A-Za-z0-9][A-Za-z0-9-]*(\[bot\])?$`; default empty), validated by `config::check`, documented in `docs/setup.md` next to `signers`. Like `require_receipt` it is read only from the remote config of the owner of the issue's repository (`config::load::load(gh, owner)`), never from a `--config` file: the existing refusal "`<file>` has another `[apply]` table than `<owner>/.github`" covers the new key too (a different `adopt_authors` is a difference).
- New file `crates/taskrock/src/apply/adopt.rs` (declared as `mod adopt;`): `pub(super) enum Adoption { Journaled, Author, Refused { author: String } }` and `pub(super) fn decide(key: &str, url: &str, author: &str, identity: &Identity, adopt_authors: &[String], journal: &BTreeMap<String, (String, u64)>) -> Adoption`. `Journaled` when the url of `journal.get(key)` equals `url`; `Author` when `author` equals `identity.login` or one of `adopt_authors` (ignoring ASCII case); else `Refused`. The journal map is `apply::journal::listed(path: &Path) -> BTreeMap<String, (String, u64)>` of the task `apply --journal` (key to url and id of the last `issue` line; a missing or unreadable file gives an empty map). `existing::record` calls `decide` in place of its comparison of the author with the login. A journal line never makes an issue exist: the marker rules of the task `apply resumes only from markers it wrote` (last line, this plan, this repository) still decide first, and a duplicate marker is still `Error::Refused("the marker for <key> is on both <url> and <url>: close one")`.
- Refusal text: `Error::Refused("<url> holds the marker of <key> and was written by <author>: it is not in the journal and not an adopted author. Close it, or ask the owner to add the login to adopt_authors in <owner>/.github/taskrock.toml")`. It is raised before any write and lists the first issue found.
- Marks: `adopt::decide` returns `Author` or `Journaled`; the keys adopted as `Author` and absent from the journal are added to `touched` in `apply::preflight` (the set that `marks::require_issues` gates together with `create`), so an adopted issue needs a mark at its current hash. A journaled issue is gated only when this run would write to it (the rule of `apply --marks`).
- `--only-owner <owner>` (`ApplyArgs.only_owner: Option<String>`, `Options.only_owner`, `Default` none; one owner, compared ignoring ASCII case). A run with it must also name the owner with `--allow-owner` (`Error::Refused("--only-owner <o> must also be named with --allow-owner")`) and the owner must own at least one issue of the draft (`Error::Refused("--only-owner <o> owns no issue of the draft")`); both are offline and come right after `apply::owners::require_allowed`. With it, `apply` creates, links, adds to a project and sets fields only for the issues whose repository belongs to that owner, and makes no call at all to a repository of another owner. The other owners' issues enter `found` from the journal (`key`, `url`, and the new `id` field of the journal's `issue` line, see the task `apply --journal`), so a blocker of another owner needs no read of its repository. An edge of an issue of this owner whose blocker is in `found` is linked as today. An edge whose blocker is of another owner and is neither in `found` nor in the journal is not linked, and `apply` prints `deferred <key> by <key>`; a later pass finds it. A pass that only deferred edges exits 0. Without `--only-owner` nothing changes. A dry run prints the `deferred` lines too.
- Tests, `crates/taskrock/tests/apply_adopt.rs` with `FakeGh` and a journal file in a `Scratch` folder: `apply_refuses_a_planted_marker` (an issue by another login that holds the marker, not journaled: `Err(Error::Refused)`, the message holds its address and `FakeGh::calls()` holds no write); `apply_adopts_a_journaled_issue` (the journal lists the key at that address, another author: adopted, no `POST` for the key); `apply_adopts_an_app_authored_issue` (the remote config of the owner has `adopt_authors = ["taskrock-apply-chainargos[bot]"]` and the issue is by that login: adopted); `a_journal_url_for_another_issue_is_refused` (the journal names address A for the key, the marker is on address B by another login: refused); `a_key_found_twice_is_refused`; `an_unjournaled_adopted_issue_needs_a_mark` (adopted by author, no journal, a stale mark: `stale <key> <file>` and `Err(Error::Refused)`; the right mark: the gate passes); `adopt_authors_from_a_local_config_is_refused`; `only_owner_writes_nothing_for_other_owners` (a copy of `fixtures/draft-orgs`: no call whose path holds a repository of the other owner); `a_blocker_of_the_other_owner_comes_from_the_journal` (the `POST` body holds the `id` of the journal line, and no `GET` was made for the other owner); `a_blocker_not_created_yet_is_deferred` (the output holds `deferred T1 by T2` and the run is `Ok`; a second pass with the journal of the first links it); `only_owner_must_be_allowed` (refused before any call). In `crates/taskrock/tests/apply_adopt_cli.rs` (the real binary, offline): `only_owner_that_owns_nothing_exits_3` (`apply <fixtures/draft-orgs> --allow-owner ChainArgos --allow-owner tailrocks --only-owner nobody`: exit code 3 and the message on standard error).
- Docs: `docs/setup.md` (`apply`: the adoption rule, `adopt_authors`, `--only-owner` and the deferred lines), `docs/structure.md` (`apply` row, child `adopt`), `README.md`, `CHANGELOG.md` heading `## 0.7.0`. Name `apply::adopt::decide` as the function that enforces the rule.

## Steps

1. Write the failing tests.
2. Add `adopt_authors` to the `[apply]` table and its check.
3. Write `adopt.rs` and call it from `existing::record`.
4. Add the unjournaled keys to `touched`.
5. Add `--only-owner`: the flag, the two offline refusals, the journal seeding and the deferred edges.
6. Edit the docs and `CHANGELOG.md`.
7. Run the Done when commands.
8. List in the pull request each mutation and the test it turned red: adopt by marker alone; trust the journal for another address; read `adopt_authors` from `--config`; skip the mark of an unjournaled issue; call another owner's repository in a pass.

## Done when

- [ ] `cargo nextest run -p taskrock --locked -E 'binary(apply_adopt) | binary(apply_adopt_cli)'` exits 0 and its summary line has `12 tests run` and no `failed`
- [ ] `cargo run --locked --quiet -p taskrock -- apply --help | grep -c -- '--only-owner'` prints `1`, and `cargo run --locked --quiet -p taskrock -- apply --help | grep -c -- '--adopt-from'` prints `0`
- [ ] `cargo run --locked --quiet -p taskrock -- apply crates/taskrock/fixtures/draft-orgs --allow-owner ChainArgos --allow-owner tailrocks --only-owner nobody >/dev/null 2>&1; test $? -eq 3` exits 0
- [ ] `cargo nextest run -p taskrock --locked -E 'binary(apply_resume_safety) | binary(apply_marks) | binary(apply_journal) | binary(apply_receipt)'` exits 0 and has no `failed`
- [ ] `mise run check` exits 0

## Out of scope

- The workflow that runs the three passes (task `The apply workflow`) and the credentials (the owner task `Create the apply credential`).
- A signature on the marker: the author test is a mistake guard against a planted or stale marker, not a defence against a caller who holds the credential. A `--journal` file that a caller supplies is trusted by `apply` as written: the protection is where the workflow gets it from (task `The apply workflow`), not a check inside `apply`.
- Changing the marker text or its place, and the Status rules.

## Capabilities

Declared in the plan and approved with this draft's digest. A builder session gets the service-account token of each vault under `credentials` and no other, and writes outside a pull request only through the protected workflow named in `external_writes`; the launcher reads this block from the approved commit, never from the issue text.

```toml
credentials = []
external_writes = []
grants = []
denies = ["github-issues:write"]
owner_login = false
admin_scope = false
risk = ["credentials"]
```
