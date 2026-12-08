+++
key = "T-OPRUN"
title = "`dispatch.ts`: dry run with the agent's login, then dispatch the apply workflow"
type = "Task"
parent = "E-SKILL"
blocked_by = ["T-APPLYWF"]
repo = "tailrocks/taskrock-plugins"
milestone = "v0.7.0"
agent = "tailrocks-architect"
runtime = "claude"
model = "claude-sonnet-5-5"
effort = "high"
review_agent = "tailrocks-security-reviewer"
review_runtime = "codex"
review_model = "gpt-6.2-sol"
review_effort = "high"
+++
## Outcome

The skill `taskrock-plan` starts an apply with one script, `plugins/taskrock/skills/taskrock-plan/scripts/dispatch.ts`, that never holds a write credential. It refuses to run when an ambient token is set, refuses a draft that is not committed and pushed, dry-runs with the agent's read-only login, prints the plan digest, and then starts the workflow `taskrock-apply` of the planning repository on `main` for the pushed commit. The workflow waits for the owner's approval on GitHub (task `Create the apply credential`); the script prints the run's address and stops. A second command of the script downloads what a run left behind. This is the control that the owner's approval means something. The receipt and the marks are the second layer.

## Decisions already made

- Files of `tailrocks/taskrock-plugins`, exactly: `plugins/taskrock/skills/taskrock-plan/scripts/dispatch.ts`, `plugins/taskrock/skills/taskrock-plan/scripts/dispatch.test.ts` and `CHANGELOG.md` (one bullet under the next heading). The script is strict TypeScript for Bun, with no dependency. `SKILL.md` is edited by the task `taskrock-plan: the large-plan path` (it waits for this one), not here.
- Usage: `bun dispatch.ts <draft folder> [<taskrock apply flags>...] [--planning-repo <owner/name>] [--max-create <n>]` and `bun dispatch.ts collect <run id> <draft folder> [--planning-repo <owner/name>]`. The planning repository defaults to `ChainArgos/platform`; `--max-create` defaults to `450` and is passed to the workflow, not to the dry run. Anything else after the draft goes to `taskrock apply` for the dry run only. A missing argument prints `usage: dispatch.ts <draft folder> [flags]` and `usage: dispatch.ts collect <run id> <draft folder>` and exits 2.
- Behaviour of `dispatch.ts <draft>`, in this order:
  1. When `GH_TOKEN` or `GITHUB_TOKEN` is set in the environment, print `an ambient GitHub token is set: the apply runs on GitHub with its own credential; unset it` and exit 3. Nothing runs.
  2. Find the repository root with `git -C <draft> rev-parse --show-toplevel`. When `git status --porcelain -- <draft>` prints anything, print `the draft has changes that are not committed: commit and push them` and exit 2. When `git rev-parse HEAD` differs from the SHA that `git ls-remote origin refs/heads/<current branch>` prints, print `HEAD is not pushed: push the planning branch` and exit 2.
  3. Run `taskrock check <draft> --json`. When `ok` or `complete` is false, print the number of findings and exit 2. Print `digest <first 8 hex characters of plan.digest after sha256:>`.
  4. Run `taskrock apply <draft> <flags> --dry-run` with the current environment (the read-only login) and print its output. Stop with its exit code when it is not 0. When the flags already contain `--dry-run`, stop here.
  5. Run `gh workflow run taskrock-apply.yml -R <planning repo> --ref main -f commit=<HEAD sha> -f draft=<draft path relative to the repository root> -f plan=<plan.id> -f digest=<the 8 characters> -f max_create=<n>`. Then run `gh run list -R <planning repo> --workflow taskrock-apply.yml --event workflow_dispatch --limit 5 --json databaseId,url,headSha,createdAt` and take the newest run created after the dispatch. Print `run <url>`, `digest <8>` and `the owner approves the deployment on GitHub after reading the run summary: the summary prints the same 8 characters`. Exit 0.
- Behaviour of `dispatch.ts collect <run id> <draft>`: `gh run view <id> -R <planning repo> --json status,conclusion`; when the run is not completed print `run <id> is <status>` and exit 11; else `gh run download <id> -R <planning repo> -n apply-state -D <draft>/.review` and read `<draft>/.review/applied.json`. When its `state` is `done` print `done` and exit 0. Otherwise print `stopped on a budget or a rate limit: commit <draft>/.review and run dispatch.ts again` and, when the file has a `resumeAt`, `after <resumeAt>`, else `after about an hour`, and exit 10. A run that the owner rejected (conclusion `cancelled` or `failure` with no artifact) prints `no apply-state: the run did not apply` and exits 12.
- `git`, `gh` and `taskrock` are resolved from `PATH`, and the script prints the absolute path of each before step 4 (they are the agent's own tools and none of them holds a write credential). The script reads no file of credentials and sets no token in any child process.
- Tests, `dispatch.test.ts` (`bun test`), with fake executables named `git`, `gh` and `taskrock` in a temporary folder at the front of `PATH` that record their arguments and environment: `refuses_an_ambient_token` (exit 3, no executable ran); `a_dirty_draft_is_refused` (exit 2, the fake `gh` never ran); `an_unpushed_head_is_refused` (exit 2); `the_digest_is_printed_before_the_dispatch` (the output holds `digest ` and eight characters before the fake `gh` got `workflow run`); `a_dry_run_flag_never_dispatches` (`taskrock` ran twice, `gh` never); `the_dispatch_names_the_pushed_commit_and_main` (the fake `gh` got `workflow run taskrock-apply.yml -R ChainArgos/platform --ref main -f commit=<sha> -f draft=<path> -f plan=<id> -f digest=<8 hex> -f max_create=450` and no token in its environment); `collect_exits_0_when_done_and_10_when_stopped` (a fake download that writes `applied.json` with each `state`; the second case prints the rerun line with `resumeAt`); `collect_of_a_rejected_run_exits_12`.
- Docs: one paragraph in the README of the plugin repository that says what the script does and that the credential is created by the owner and lives only in the Environment `taskrock-apply`.

## Steps

1. Write the failing tests with the fake executables.
2. Write `dispatch.ts`.
3. Add the changelog bullet and the README paragraph.
4. Run the Done when commands.
5. List in the pull request each mutation and the test it turned red: dispatch without the dry run; accept an ambient token; dispatch an unpushed head; dispatch another ref than `main`; print the digest after the dispatch.

## Done when

- [ ] `bun test plugins/taskrock/skills/taskrock-plan/scripts/dispatch.test.ts` exits 0 and its summary has `8 pass` and `0 fail`
- [ ] `env GH_TOKEN=x bun plugins/taskrock/skills/taskrock-plan/scripts/dispatch.ts crates >/dev/null 2>&1; test $? -eq 3` exits 0
- [ ] `bun plugins/taskrock/skills/taskrock-plan/scripts/dispatch.ts 2>&1 | grep -c '^usage: dispatch.ts'` prints `2`
- [ ] `grep -rn 'o[p] run\|biom[e]tric\|apply\.e[n]v\|ghp_\|github_pat_' plugins/taskrock/skills/taskrock-plan/scripts` exits 1 with no output
- [ ] `mise run check` exits 0

## Out of scope

- The workflow itself (task `The apply workflow`) and creating the Apps and the Environment (the owner task `Create the apply credential`).
- The text of `SKILL.md` (the next task).
- Minting a token, in the script or anywhere else on the agent's machine.
