+++
key = "T-MIGOPEN"
title = "Open the converted ChainArgos draft in the review app"
type = "Task"
parent = "E-MIGRATE"
blocked_by = ["T-MIGRATE", "T-RV8"]
milestone = "v0.7.0"
agent = "tailrocks-frontend-engineer"
runtime = "claude"
model = "claude-sonnet-5-5"
effort = "medium"
review_agent = "tailrocks-code-reviewer"
review_runtime = "codex"
review_model = "gpt-6.2-sol"
review_effort = "medium"
+++
## Outcome

The review app opens the converted ChainArgos draft, the executive view reads, and the owner can start the first review. Any defect that only a draft of this size shows (a slow load, a wrong count, a crash on a key with a plan prefix) is a Bug under this initiative, found here and not in the owner's first hour.

## Decisions already made

- Input: the draft folder of the task `Convert the ChainArgos roadmap into one draft`, as its pull request names it. Run the review app on a copy (`bun packages/taskrock-review/src/cli.ts <copy>`) and never on the planning branch itself.
- Check three things and write the numbers in the pull request: the snapshot is `ok` and `complete` with more than 900 issues and loads in under 5 seconds; `#/` shows a headline, a problem and the risks that come from `_shared/story.md` and the Initiative sections, and every part page lists its tasks; the decision queue lists every owner task of the draft.
- The pull request changes no file when everything passes: it adds the numbers to `packages/taskrock-review/README.md` under "Tested on a roadmap of this size" and nothing else.

## Steps

1. Copy the draft to a temporary folder and start the app on it.
2. Run the three checks with the API (`curl` on `/api/snapshot` and `/api/queue`), then open `#/` and one part page with the browser tooling of the package.
3. Write the numbers in the README section; file a Bug for each failure.

## Done when

- [ ] `( bun packages/taskrock-review/src/cli.ts <copy of the draft> --port 4192 & P=$!; for i in $(seq 100); do curl -sf http://127.0.0.1:4192/api/snapshot > /dev/null && break; sleep 0.3; done; curl -s http://127.0.0.1:4192/api/snapshot | jq -e '.state.kind == "ok" and (.state.report.issues | length) > 900'; S=$?; kill $P; exit $S )` exits 0
- [ ] `grep -c 'Tested on a roadmap of this size' packages/taskrock-review/README.md` prints `1`
- [ ] `mise run check` exits 0

## Out of scope

- Fixing a defect that the check finds: each is its own Bug.
- Creating issues: the owner reviews first.
