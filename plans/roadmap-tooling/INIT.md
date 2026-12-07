+++
key = "INIT"
title = "Roadmap-scale planning: large drafts, waves and a local review loop"
type = "Initiative"
milestone = "v0.7.0"
+++
## Outcome

- taskrock 0.5.3 is released with the fixes that are merged after 0.5.2.
- Repository names are compared through one case-insensitive type, so the bugs of the same class in `setup`, `apply` and `stack` cannot come back.
- One draft folder holds a roadmap of about 1,000 issues: subfolders, a project for each issue and a config for each organization, and `taskrock check <draft> --json` prints the parsed draft with a SHA-256 for each issue.
- `taskrock apply` stops cleanly on its creation budget or on a GitHub rate limit with exit code 10, and the same command run again finishes the work.
- `taskrock check` refuses a blocker in a later wave, a Done when that waits on itself, a body that points at a plan file, and an owner spelled in two ways. One `taskrock-embed` block pulls a shared section into a body.
- `taskrock apply --marks <file>` refuses an issue that is not approved at its current hash.
- The repository `tailrocks/taskrock-review` holds a local review app: the map, the issue page and the marks list, fed by `check --json`.
- The skill `taskrock-plan` has a path for large plans: a planning branch, one subagent for each epic, the review loop and a resumable apply.
- The plan preview that the owner asked for is built from stored files: a computed timeline toward 2026-12-31, the system, ER, gRPC and GraphQL views, lineage, and the taskrock cairn mark. The core tool gets only the keys `size` and `builds` and whole-file embeds; the parsing and the views are in `taskrock-review`.

## Why

A 1,000-issue, multi-organization roadmap was planned in a session with scripts that were thrown away: a 2,736-line converter, four embed notations, a graph checker, a cross-plan blocker file and a batch scheduler. taskrock already checks cycles, routing and sections offline, and `apply` is idempotent by a marker. What was missing is a draft that scales (subfolders, a project for each issue, a config for each organization), an `apply` that stops and resumes under GitHub's creation limit, the draft as JSON for a review tool, and an approval gate that goes stale when an issue changes. The owner decided on 2026-12-08 to build these in the tool and in a separate local package, and not to port the session scripts.

## Not yet specified

- The ChainArgos migration of the 73 inline schema blocks into schema files, and the sizing of its 849 tasks. It is a separate plan of the owner, started by the owner task `Plan the ChainArgos migration of inline schema blocks`.
- Publishing `@tailrocks/taskrock-review` to npm. The package runs with `bunx github:tailrocks/taskrock-review <draft>` until the owner asks for more.
- A `taskrock waves` command that fills milestones from seeds. It waits for a second roadmap that needs it.

## Out of scope

- `plan import` and `plan export` commands, a `review serve` command in the Rust binary and a batch scheduler for `apply`.
- Porting the session scripts (`convert.ts`, `embed.ts`, `graph-check.ts`, `apply-batches.ts`).
- A hosted review service. The review app binds `127.0.0.1` and calls no GitHub API.
- Parsers for SQL, proto or GraphQL in the Rust core: they live in `taskrock-review`.
- A catalog-wide force-directed graph, a whole-schema GraphQL graph, a query runner and Monte Carlo schedules.

## Done when

Friction: a Bug that an agent files while it builds this initiative is filed under this initiative, with its milestone. It counts. The initiative is not done while it is open.

- [ ] `test "$(printf '0.7.0\n%s\n' "$(taskrock --version | cut -d' ' -f2)" | sort -V | head -n1)" = 0.7.0` exits 0 (the installed taskrock is 0.7.0 or newer), and `taskrock check <any draft folder> --json | jq -e '.schema == 1'` exits 0
- [ ] `gh api repos/tailrocks/taskrock-review --jq .name` prints `taskrock-review`
- [ ] For each repository of the project: `gh api "repos/tailrocks/<repo>/milestones?state=all" --paginate --jq '.[].title'` lists `v0.5.3` and `v0.6.0` (a repository without one of them fails this box). In each repository of `taskrock`, `taskrock-plugins`, `taskrock-sandbox` and `taskrock-review`: `gh issue list --repo tailrocks/<repo> --milestone "v0.5.3" --state open --json number --jq length` prints `0`, and the same command with `v0.6.0` prints `0`
- [ ] For each repository of the project: `gh api "repos/tailrocks/<repo>/milestones?state=all" --paginate --jq '.[].title'` lists `v0.7.0` (a repository without the milestone fails this box). In each repository except `taskrock`: `gh issue list --repo tailrocks/<repo> --milestone "v0.7.0" --state open --json number --jq length` prints `0`. In `taskrock`: `gh issue list --repo tailrocks/taskrock --milestone "v0.7.0" --state open --json number --jq '[.[] | select(.number != <initiative number>)] | length'` prints `0`. For the initiative and for each Epic, open or closed: `gh api repos/tailrocks/taskrock/issues/<number>/sub_issues --paginate --jq '[.[] | select(.state == "open")] | length'` prints `0`
