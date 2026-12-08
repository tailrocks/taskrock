+++
key = "INIT"
title = "Roadmap-scale planning: large drafts, a safe apply and a local review loop"
type = "Initiative"
milestone = "v0.8.0"
+++
## Outcome

- taskrock 0.5.3 is released with the fixes that are merged after 0.5.2.
- Repository names are compared through one case-insensitive type that also refuses a path-like name, so the bugs of the same class in `setup`, `apply` and `stack` cannot come back.
- One draft folder holds a roadmap of about 1,000 issues: subfolders, a project for each issue and a config for each organization, and `taskrock check <draft> --json` prints the parsed draft with an approval hash for each issue (one written contract, `docs/approval-hash.md`, with test vectors that the core and the review app both read: it covers the text, the part, the order and the owner-gate flag), a plan hash and digest, one findings shape and the parse faults as findings. A fixture of the ChainArgos shape (19 plans, cross-plan blockers) checks clean.
- `taskrock apply` stops cleanly on its creation budget or on a GitHub rate limit with exit code 10, adopts only markers that it wrote, records each issue in a journal and in a result file (`--result`, schema 1) that the review app reads, writes only to allowed owners, and the same command run again finishes the work.
- `taskrock apply --marks <file>` refuses what is not approved at its current hash (every front matter key and the plan defaults are in the hash), and before the first ChainArgos apply it verifies a receipt signed with a 1Password key that needs the owner's biometric. The control is the credential: the GitHub token that creates issues exists only in 1Password and reaches `taskrock apply` through `op run` with the owner's biometric, and no agent environment has it; the marks and the receipt are mistake guards. The first ChainArgos apply uses the tagged 0.7.0 release binary.
- `taskrock check` refuses a blocker in a later wave, a Done when that waits on itself or reads a plan file, a body that points at a plan file, an owner spelled in two ways, text that the owner cannot see but a builder reads (tag characters, bidirectional controls, zero-width characters, HTML comments), and a title or a body that a builder cannot use. One `taskrock-embed` block pulls a shared section into a body. The Initiative template has a `Risks` section.
- The package `packages/taskrock-review` of this repository is the local review app: an executive view generated from the draft, the issue page by key, the milestone list, the plan chart and the dependency map, a review page with a readiness panel, per-issue marks tied to the hash the owner saw, what changed since approval, the agent's reply, the decision queue, the plan health strip, change-request export, apply progress, a computed timeline toward 2026-12-31 and a cut simulator.
- The schema explorers (system, ER, gRPC, GraphQL, lineage and the cairn mark) follow in 0.8.0, and the ChainArgos roadmap is converted into one draft that the app opens.
- The skill `taskrock-plan` has a path for large plans.

## Why

A 1,000-issue, multi-organization roadmap was planned in a session with scripts that were thrown away: a 2,736-line converter, four embed notations, a graph checker, a cross-plan blocker file and a batch scheduler. taskrock already checks cycles, routing and sections offline, and `apply` is idempotent by a marker. What was missing is a draft that scales (subfolders, a project for each issue, a config for each organization), an `apply` that stops and resumes under GitHub's creation limit and trusts only its own markers, the draft as JSON for a review tool, an approval gate that goes stale when anything an issue writes changes, and an executive view that the owner can read in five minutes and that comes from the draft, so the words read and the issues approved have one source. The review round of 2026-12-08 found that the first drafts of this plan predated the executive view, put the review loop at the end of a 46-step chain, and approved text the owner had not seen. This plan keeps the review package inside this repository, in three parallel trains instead of one queue: train A unblocks a safe apply (the epics "One draft holds a whole roadmap", "`apply` stops cleanly", "The approval gate"), train B is the review loop (the review app, the timeline, the preview), and train C is checks and hygiene ("RepoName", "Large-plan rules"). The review loop ends at depth 13 of the dependency chain (it was about 30), release 0.6.0 at depth 6 (it was 13), the longest chain is 26 (it was 46), and 11 tasks need nothing and start at once. The plan is 106 issues: this Initiative, 15 Epics and 90 Tasks, 8 of them owner tasks. The first review and the first apply of a roadmap need 60 of the 90 tasks, 4 of them owner tasks (58 in `tailrocks/taskrock` and 2 in `tailrocks/taskrock-plugins`), and they include the 0.7.0 release and its tag, because the first ChainArgos apply uses the tagged binary and the receipt and the skill ship in 0.7.0; the embed, `builds` and path rules, the schema explorers, `apply --verify` (optional), the 0.8.0 release and the other three tags are off that path. These numbers come from the graph script (`scratchpad` of the review rounds) and `taskrock check`, and are recomputed when a task is added.

## Risks

- The generated CI (`velnor-gen`) may not run Bun. The package checks run as a test of the Cargo workspace, so no workflow is edited; the task that wires it proves it with a red run. If the runner has no `bun`, the tool list of the generator is the place to fix it, never a hand-written workflow.
- The three trains edit the same crate, docs and `CHANGELOG.md` heading at once. Each task depends only on what it needs; the later pull request rebases and keeps both sides, and a reviewer reads the conflict.
- The prototype of the review page keeps changing while the plan is reviewed. The snapshot in `_assets/review-page` is the state of 2026-12-08 09:27; the planner refreshes it from the prototype before `apply`, and the first task of the package imports it as one commit so nothing is lost.
- Neither agent pace is measured on this platform. The timeline shows the accepted pace (half a day for a medium task in one lane) and the capacity-model pace with equal weight, and a tripwire compares real merges with both after the first wave.
- Credential gating, not a check, is the control. An agent chooses its own command line, so `--marks`, `--allow-owner` and the signed receipt protect against mistakes (a stale approval, a retargeted plan, a click on another plan), not against the agent that runs `apply`. The control is that the GitHub token that can create issues exists only in 1Password and is released by the owner's biometric through `op run` (tasks `Create the apply credential` and `apply.ts: dry run with the agent's login, then op run`); the agents' own login cannot create an issue. The receipt is a second layer and is only as strong as the 1Password setting "ask for every request".
- The signed receipt needs the 1Password SSH agent and `ssh-keygen` on the owner's machine. Without them the first ChainArgos apply cannot pass its second layer; a dry run and this plan stay advisory.
- Which binary applies ChainArgos: the tagged 0.7.0 release, because the receipt chain (the review app tasks, the receipt, its owner key) is part of 0.7.0 and not of 0.6.0, and the owner approves a release and not a commit. The task `Approve and run the first ChainArgos apply` waits for the release and its tag; 0.6.0 is not the start.
- `apply` never updates an issue that exists. A draft edit after the first apply is not applied, and `apply` says so (the confirm step and the resume check `--allow-draft-change`); the optional 0.8.0 task `apply --verify` reads GitHub back and prints each drift.
- This repository is public. The planning branch and the snapshot must not hold a company's plan content (the ChainArgos executive words, its roadmap text). The snapshot leaves them out; the source of the prototype still names some product words in its UI text, so the branch is deleted after the first task of the review app, the approval hash contract and `apply --result` have merged (they read `_assets` and `_spec`), and a planner who wants none of it public scrubs `src/map-content.ts` and `src/mapdata.ts` of the snapshot first.
- A git install of the repository installs only the root `package.json` dependencies. A test fails when the root and the package disagree.
- A change of the `check --json` output or of a core fixture makes the package copies of them red; the pull request that makes the change updates the copies (a sync test names them).

## Not yet specified

- Publishing the review app to npm. It runs with `bunx taskrock-review@github:tailrocks/taskrock#<tag>` until the owner asks for more.
- A `taskrock waves` command that fills milestones from seeds. It waits for a second roadmap that needs it.

## Out of scope

- `plan import` and `plan export` commands, a `review serve` command in the Rust binary and a batch scheduler for `apply`.
- Porting the session scripts (`convert.ts`, `embed.ts`, `graph-check.ts`, `apply-batches.ts`).
- A hosted review service. The review app binds `127.0.0.1` and calls no GitHub API.
- A separate repository for the review app: it splits only when a second consumer appears.
- Parsers for SQL, proto or GraphQL in the Rust core: they live in `packages/taskrock-review`.
- A catalog-wide force-directed graph, a whole-schema GraphQL graph, a query runner and Monte Carlo schedules.

## Done when

Friction: a Bug that an agent files while it builds this initiative is filed under this initiative, with its milestone. It counts. The initiative is not done while it is open.

- [ ] `test "$(printf '0.8.0\n%s\n' "$(taskrock --version | cut -d' ' -f2)" | sort -V | head -n1)" = 0.8.0` exits 0 (the installed taskrock is 0.8.0 or newer), and `taskrock check <any draft folder> --json | jq -e '.schema == 1 and has("complete")'` exits 0
- [ ] `gh api repos/tailrocks/taskrock/contents/packages/taskrock-review/package.json --jq .name` prints `package.json`
- [ ] For each repository of the project: `gh api "repos/tailrocks/<repo>/milestones?state=all" --paginate --jq '.[].title'` lists `v0.5.3`, `v0.6.0`, `v0.7.0` and `v0.8.0` (a repository without one of them fails this box). In each repository of `taskrock`, `taskrock-plugins` and `taskrock-sandbox`: `gh issue list --repo tailrocks/<repo> --milestone "v0.5.3" --state open --json number --jq length` prints `0`, and the same command with `v0.6.0`, `v0.7.0` and `v0.8.0` prints `0` (in `taskrock` the `v0.8.0` command is `gh issue list --repo tailrocks/taskrock --milestone "v0.8.0" --state open --json number --jq '[.[] | select(.number != <initiative number>)] | length'`)
- [ ] For the initiative and for each Epic, open or closed: `gh api repos/tailrocks/taskrock/issues/<number>/sub_issues --paginate --jq '[.[] | select(.state == "open")] | length'` prints `0`
- [ ] `git ls-remote --exit-code --heads https://github.com/tailrocks/taskrock plan/roadmap-tooling` exits 2 (the planning branch is deleted after the first task of the review app, the approval hash contract and `apply --result` are merged: they are the only readers of `_assets` and `_spec`)
