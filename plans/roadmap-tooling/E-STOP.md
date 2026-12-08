+++
key = "E-STOP"
title = "`apply` stops cleanly on a limit and resumes safely"
type = "Epic"
parent = "INIT"
milestone = "v0.6.0"
+++
## Outcome

- A GitHub rate limit ends any command with the typed error `Error::RateLimited` and exit code 10, with the wait when GitHub tells it.
- `taskrock apply --max-create <n>` stops before its (n+1)th write with exit code 10, and the same command run again creates only what is missing.
- A rerun adopts an issue as its own only from a marker that the authenticated user wrote, at the end of the body, for this plan and this repository; a duplicate marker is refused.
- `apply` prints each created or found issue at the moment it is handled, `--journal <file>` records them with the stop reason, and `--result <file>` writes the result file (state, counts, `resumeAt`, the key-to-issue map) that the review app reads.

## Decisions already made

- GitHub's content-creation limit (about 500 creations an hour) outlasts the five waits of 60 seconds in `RealGh`, so a large `apply` died half way. Exit code 10 has the meaning that `pr status` already gives it: the work waits for something that changes on its own.
- A rerun converges because each created issue ends with the marker `<!-- taskrock:<plan id>:<key> -->`, blockers are read before they are added, and project items are checked before they are added. The marker is trusted only from its author (`Resume` task).
- Order: the typed error first, then the budget, then the resume rules, then the journal. `RateLimited` does not wait for the size or project tasks.
- Train A (unblock a safe apply). It starts at once: the rate-limit task needs nothing.

## Not yet specified

None.

## Out of scope

- A scheduler that waits and reruns. The skill reruns the command; the tool never sleeps for an hour.
- Changing the 60-second retries of other commands.

## Done when

- [ ] `gh api repos/tailrocks/taskrock/issues/<number of this issue>/sub_issues --paginate --jq '[.[] | select(.state == "open")] | length'` prints `0`
- [ ] `cargo run --locked --quiet -p taskrock -- apply --help | grep -c -- '--max-create\|--journal\|--result'` prints `3`
