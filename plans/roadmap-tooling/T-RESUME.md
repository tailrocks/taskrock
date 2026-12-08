+++
key = "T-RESUME"
title = "`apply` resumes only from markers it wrote, and prints each issue as it is handled"
type = "Task"
parent = "E-STOP"
blocked_by = ["T-BUDGET", "T-REPO2", "T-OPTS"]
milestone = "v0.6.0"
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

A rerun of `taskrock apply` adopts an existing issue as its own only when the marker `<!-- taskrock:<plan id>:<key> -->` was written by the authenticated user, ends the body, names the plan and sits in the expected repository, and it refuses a duplicate marker. `apply` prints `created <key> <url>` and `exists <key> <url>` the moment each issue is handled, so a stop on the budget or on a rate limit loses no line. A listing that lags behind the writes cannot make a rerun create a key twice. The marker of this plan on an issue that another login wrote is a refusal, not a silent duplicate. The Status rules of `apply/status.rs` do not change.

## Decisions already made

- Why: today any issue whose body holds the marker text is adopted (no author check, the last match wins). Anyone who can open an issue in the repository can plant a marker and make `apply` skip, or attach blockers and fields to, an issue of theirs. Resume must be as strict as creation.
- The authenticated identity: one read `GET user` per run through the `Gh` trait, the `login` compared ignoring ASCII case. When `GET user` answers 403 `Resource not accessible by integration` (a GitHub App installation token), the run tries `GET app` once and uses `<slug>[bot]`, the login under which GitHub shows what an App creates (unverified: GitHub may require an App JWT for `GET app`; a build that finds it so keeps only the next line). A token whose identity cannot be read is `Error::Refused("cannot read the identity of the token: run apply with a user token or a GitHub App installation token")`.
- There is no flag that names another author. A caller-typed `--adopt-from` would let whoever runs `apply` choose whom to trust. The task `apply adopts only issues it can prove are its own` lets a resume under another login adopt an issue that the journal lists or whose author the organization config names in `adopt_authors`, and no flag does.
- The author test is a guard against a planted or stale marker and against a resume under the wrong token. It is not a defence against a caller who holds the same login: an agent that runs `apply` with the owner's token is that login. The control for that is the workflow gate: the credential that creates issues exists only inside a workflow run that the owner approves (tasks `Create the apply credential` and `The apply workflow`).
- `crates/taskrock/src/apply/existing.rs`, function `record` (it is called for an issue of the listing and for an issue found by the probe, so both get the checks; it gets the authenticated login as a parameter): an issue counts as existing for key `K` only when all hold: its `user.login` equals the authenticated login (ignoring ASCII case); the marker for `K` is the last non-blank line of the body; the plan id in the marker equals `draft.plan.id`; the repository of the issue (the last two path segments of its `repository_url`, parsed with `RepoName`) equals the repository of the draft issue. The three outcomes of a marker that fails a test: the marker is of another plan, or is not the last line, or is in another repository: skipped, and `apply` prints `ignored <key> <url>: <reason>` (`another plan`, `not at the end`, `another repository`); the marker is of this plan, at the end, in the right repository, and the author is another login: `Error::Refused("<url> holds the marker of <key> and was written by <login>, not by <authenticated>: close it, or run apply under the login that created it")` (an ignored marker would make every key look missing and create it a second time; counting it would let one planted issue block `apply`, so the run stops and says who). Two issues that hold the marker of one key in one repository give `Error::Refused("the marker for <key> is on both <url> and <url>: close one")`.
- Progress lines: in `apply/create.rs` and `apply/existing.rs` the lines `created <key> <url>` and `exists <key> <url>` are written to standard output (flushed) at the moment the issue is created or found, in creation order, before the next write. A run that stops on `Error::CreateBudget` or `Error::RateLimited` has printed the lines of what it did.
- Listing lag: the probe exists and stays as it is. `look_past_listing` in `crates/taskrock/src/apply/existing.rs` reads the highest issue number `N` of the listing, then `GET repos/<owner>/<repo>/issues/<N+1>`, `<N+2>` and so on, treats an issue found that way like a listed one, skips a pull request, and ends only after `MISSING_LIMIT = 3` answers in a row are HTTP 404 or 410, so a gap of one or two deleted numbers does not end it and there is no cap of 20 (a lag of more than 20 is found). This task adds the author, plan, repository and last-line checks to `record`, which the probe also calls; it does not rewrite the probe.
- Status: not changed by this task. `crates/taskrock/src/apply/status.rs` keeps `untriaged` (an open item at `Todo` with no Agent goes to Triage) and the `fresh || item.status.is_none() || untriaged(item)` rule, because the project's own `Item added to project` workflow (`crates/taskrock/src/setup/workflows.rs`) sets `Todo` within seconds of the add, and the second read after `options.poll` exists for the same race. An issue that has any other Status is never changed. `existing_bug_at_todo_without_routing_goes_to_triage` in `crates/taskrock/src/apply/status/tests/rerun.rs` stays as it is and green.
- Tests, in `crates/taskrock/tests/apply_resume_safety.rs` with `FakeGh` (copy replies from `apply/tests.rs` and `tests/apply_resume.rs`): `a_marker_by_another_login_is_refused` (a marker of this plan by another login: `Err(Error::Refused)` naming the login and no `POST`); `a_github_app_token_is_accepted_as_an_identity` (`GET user` answers 403 `Resource not accessible by integration`, `GET app` answers `{"slug":"ci"}`: an issue by `ci[bot]` is adopted); `a_marker_in_the_middle_of_the_body_is_ignored`; `a_marker_of_another_plan_is_ignored`; `a_marker_in_another_repository_is_ignored`; `two_issues_with_one_marker_are_refused`; `created_lines_are_printed_before_a_budget_stop` (`--max-create 2`: the captured output has the two `created` lines and the run is `Err(Error::CreateBudget)`); `created_lines_are_printed_before_a_rate_limit_stop`; `a_lagging_listing_does_not_duplicate` (the listing misses the issue that the previous run created last; the probe finds it; no `POST` for its key); `a_404_gap_in_the_middle_does_not_end_the_probe` (the listing ends at issue number 10; numbers 11 and 13 hold markers of this plan and number 12 answers 404: both are found); `a_lag_over_20_is_still_found` (25 numbers past the listing, each with a marker: all 25 are found, no `POST`); `a_new_report_goes_to_triage` (a Bug that this run created: the project's workflow has set its item to `Todo` and no one routed it, so the item goes to Triage; the item is at `Todo`, not without a Status).
- Docs: `docs/setup.md` (`apply`: the marker rule and the lines), `docs/structure.md` (`existing`), `README.md`, `CHANGELOG.md` heading `## 0.6.0`. Name `apply::existing` as the module that enforces the rule and state the four conditions.

## Steps

1. Write the failing tests.
2. Read the authenticated user once and pass the login to `existing`.
3. Apply the four conditions in `record` and the refusal of a foreign author; print the ignored lines.
4. Print the progress lines at the moment of each write or find.
5. Edit the docs and `CHANGELOG.md`; run the Done when commands.
6. List in the pull request each mutation and the test it turned red: skip the author test; ignore a foreign marker instead of refusing; accept a marker in the middle; take the last duplicate; print the lines after the loop; end the probe at the first 404; cap the probe at 20.

## Done when

- [ ] `cargo nextest run -p taskrock --locked -E 'binary(apply_resume_safety)'` exits 0 and its summary line has `12 tests run` and no `failed`
- [ ] `cargo nextest run -p taskrock --locked -E 'test(existing_bug_at_todo_without_routing_goes_to_triage)'` exits 0, and `git diff --stat origin/main...HEAD -- crates/taskrock/src/apply/status.rs crates/taskrock/src/apply/status` prints nothing (the Status rules are untouched)
- [ ] `cargo nextest run -p taskrock --locked -E 'binary(apply_resume)'` exits 0 and has no `failed`
- [ ] `mise run check` exits 0

## Out of scope

- A signature on the marker: the author check is a mistake guard, not a control.
- Any change of the Status rules, and any change of `look_past_listing` beyond what `record` needs.
- Changing the marker text or its place for new issues (it is already at the end).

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
