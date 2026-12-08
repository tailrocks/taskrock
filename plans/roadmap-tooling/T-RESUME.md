+++
key = "T-RESUME"
title = "`apply` resumes only from markers it wrote, and prints each issue as it is handled"
type = "Task"
parent = "E-STOP"
blocked_by = ["T-BUDGET", "T-REPO2"]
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

A rerun of `taskrock apply` adopts an existing issue as its own only when the marker `<!-- taskrock:<plan id>:<key> -->` was written by the authenticated user, ends the body, names the plan and sits in the expected repository, and it refuses a duplicate marker. `apply` prints `created <key> <url>` and `exists <key> <url>` the moment each issue is handled, so a stop on the budget or on a rate limit loses no line. A listing that lags behind the writes cannot make a rerun create a key twice. A resumed Bug or Feature gets its Status from what is on GitHub, not from this run.

## Decisions already made

- Why: today any issue whose body holds the marker text is adopted (no author check, the last match wins). Anyone who can open an issue in the repository can plant a marker and make `apply` skip, or attach blockers and fields to, an issue of theirs. Resume must be as strict as creation.
- The authenticated user: one read `GET user` per run through the `Gh` trait, the `login` compared ignoring ASCII case. A token that cannot read it is `Error::Refused("cannot read the user of the token")`.
- `crates/taskrock/src/apply/existing.rs`: an issue counts as existing for key `K` only when all hold: its `user.login` equals the authenticated login; the marker for `K` is the last non-blank line of the body; the plan id in the marker equals `draft.plan.id`; the repository of the issue (the last two path segments of its `repository_url`, parsed with `RepoName`) equals the repository of the draft issue. An issue with a marker that fails the first three tests is skipped and `apply` prints `ignored <key> <url>: the marker was not written by <login>` (or `not at the end`, `another plan`). Two issues that hold the marker of one key in one repository give `Error::Refused("the marker for <key> is on both <url> and <url>: close one")`.
- Progress lines: in `apply/create.rs` and `apply/existing.rs` the lines `created <key> <url>` and `exists <key> <url>` are written to standard output (flushed) at the moment the issue is created or found, in creation order, before the next write. A run that stops on `Error::CreateBudget` or `Error::RateLimited` has printed the lines of what it did.
- Listing lag: after the listing of a repository, before its first creation, `apply` reads the highest issue number `N` of the listing, then probes `GET repos/<owner>/<repo>/issues/<N+1>`, `<N+2>` and so on until the first 404, and treats an issue found that way like a listed one. A pull request in the numbering (a probe that answers a pull request) is skipped and counts as a number. At most 20 probes.
- Status of a resumed issue: `apply/status.rs` sets Triage or Todo only for an issue that the project item has no Status for yet. It reads the item before it writes and never takes the decision from the `fresh` flag of the run. An issue that already has a Status is never changed by a rerun.
- Tests, in `crates/taskrock/tests/apply_resume_safety.rs` with `FakeGh` (copy replies from `apply/tests.rs` and `tests/apply_resume.rs`): `a_marker_by_another_user_is_ignored_and_reported`; `a_marker_in_the_middle_of_the_body_is_ignored`; `a_marker_of_another_plan_is_ignored`; `a_marker_in_another_repository_is_ignored`; `two_issues_with_one_marker_are_refused`; `created_lines_are_printed_before_a_budget_stop` (`--max-create 2`: the captured output has the two `created` lines and the run is `Err(Error::CreateBudget)`); `created_lines_are_printed_before_a_rate_limit_stop`; `a_lagging_listing_does_not_duplicate` (the listing misses the issue that the previous run created last; the probe finds it; no `POST` for its key); `a_resumed_issue_keeps_its_status` (a Bug whose item has Status `In Progress` is not set to Triage); `a_new_report_goes_to_triage`.
- Docs: `docs/setup.md` (`apply`: the marker rule and the lines), `docs/structure.md` (`existing`), `README.md`, `CHANGELOG.md` heading `## 0.6.0`. Name `apply::existing` as the module that enforces the rule and state the four conditions.

## Steps

1. Write the failing tests.
2. Read the authenticated user once and pass the login to `existing`.
3. Apply the four conditions and the duplicate refusal; print the ignored lines.
4. Print the progress lines at the moment of each write or find.
5. Add the probe after the listing.
6. Make `status.rs` read the item before it writes.
7. Edit the docs and `CHANGELOG.md`; run the Done when commands.
8. List in the pull request each mutation and the test it turned red: skip the author test; accept a marker in the middle; take the last duplicate; print the lines after the loop; skip the probe; set Status from `fresh`.

## Done when

- [ ] `cargo nextest run -p taskrock --locked -E 'binary(apply_resume_safety)'` exits 0 and its summary line has `10 tests run` and no `failed`
- [ ] `cargo nextest run -p taskrock --locked -E 'binary(apply_resume)'` exits 0 and has no `failed`
- [ ] `mise run check` exits 0

## Out of scope

- A signature on the marker: the author check is the control.
- Changing the marker text or its place for new issues (it is already at the end).
