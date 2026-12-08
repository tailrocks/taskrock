+++
key = "T-OPRUN"
title = "`dispatch.ts`: dry run with the agent's login, then dispatch the apply workflow"
type = "Task"
parent = "E-SKILL"
blocked_by = ["T-APPLYWF", "T-LAUNCH"]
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

The skill `taskrock-plan` starts an apply with one script, `plugins/taskrock/skills/taskrock-plan/scripts/dispatch.ts`, that never holds a write credential. It refuses to run when an ambient token is set, refuses a draft that is not committed and pushed, dry-runs with the agent's read-only login, prints the whole plan digest, and then starts the workflow `taskrock-apply` of the gate repository `ChainArgos/taskrock-gate` on `main` for the pushed commit of the planning repository. The workflow waits for the owner's approval on GitHub (task `Create the apply credential`); the script prints the run's address and stops. A second command of the script downloads what a run left behind, for the agent to read; the agent commits nothing of it (round 6, F8: the journal of a rerun is the artifact of the earlier run, named by `--resume-run`). This is the control that the owner's approval means something. The receipt and the marks are the second layer.

## Decisions already made

- Files of `tailrocks/taskrock-plugins`, exactly: `plugins/taskrock/skills/taskrock-plan/scripts/dispatch.ts`, `plugins/taskrock/skills/taskrock-plan/scripts/dispatch.test.ts` and `CHANGELOG.md` (one bullet under the next heading). The script is strict TypeScript for Bun, with no dependency. `SKILL.md` is edited by the task `taskrock-plan: the large-plan path` (it waits for this one), not here.
- Usage: `bun dispatch.ts <draft folder> [<taskrock apply flags>...] [--planning-repo <owner/name>] [--gate-repo <owner/name>] [--max-create <n>] [--resume-run <run id>]` and `bun dispatch.ts collect <run id> <draft folder> [--gate-repo <owner/name>]`. The planning repository defaults to `ChainArgos/platform` and the gate repository to `ChainArgos/taskrock-gate`. The script holds no dispatch key and no dispatch token (review round 6c, cross-model finding on the dispatch Apps: Actions write also cancels runs and deletes logs, and no permission can be limited to named workflows): it starts the workflow through the launcher of the ChainArgos plan (07 N4.76, N4.82), at the path in the environment variable `AGENT_LAUNCHER`, which the launcher sets for a session whose task declares `agent-github-dispatch`. The launcher alone holds the dispatch Apps' keys, refuses every workflow but `taskrock-apply.yml`, `issue-writer.yml` and `admin-ops.yml` on `main`, and logs who asked. `--max-create` defaults to `450` and is passed to the workflow, not to the dry run. Anything else after the draft goes to `taskrock apply` for the dry run only. A missing argument prints `usage: dispatch.ts <draft folder> [flags]` and `usage: dispatch.ts collect <run id> <draft folder>` and exits 2.
- Behaviour of `dispatch.ts <draft>`, in this order:
  1. When `GH_TOKEN` or `GITHUB_TOKEN` is set in the environment, print `an ambient GitHub token is set: the apply runs on GitHub with its own credential; unset it` and exit 3. When `"$AGENT_LAUNCHER" check-host` exits non-zero (a login of the owner in the default `gh` configuration, an `oauth_token` in `hosts.yml` or a keychain item: an environment variable is not the only place a login can sit), print `the host holds a login: run check-host` and exit 3. Nothing runs.
  2. Find the repository root with `git -C <draft> rev-parse --show-toplevel`. When `git status --porcelain -- <draft>` prints anything, print `the draft has changes that are not committed: commit and push them` and exit 2. When `git rev-parse HEAD` differs from the SHA that `git ls-remote origin refs/heads/<current branch>` prints, print `HEAD is not pushed: push the planning branch` and exit 2.
  3. Run `taskrock check <draft> --json`. When `ok` or `complete` is false, print the number of findings and exit 2. Print `digest <the 64 hex characters of plan.digest after sha256:>` (the whole value, never a prefix: round 6, F10).
  4. Run `taskrock apply <draft> <flags> --dry-run` with the current environment (the read-only login) and print its output. Stop with its exit code when it is not 0. When the flags already contain `--dry-run`, stop here.
  5. Run `"$AGENT_LAUNCHER" dispatch taskrock-apply.yml -R <gate repo> --ref main -f commit=<HEAD sha> -f draft=<draft path relative to the repository root> -f plan=<plan.id> -f digest=<the 64 characters> -f max_create=<n>` and `-f resume_run=<run id>` when `--resume-run` was given (the id must be a number: otherwise print `--resume-run takes a run id` and exit 2). Then run `gh run list -R <gate repo> --workflow taskrock-apply.yml --event workflow_dispatch --limit 5 --json databaseId,url,headSha,createdAt` and take the newest run created after the dispatch. Print `run <url>`, `digest <64>` and `the owner approves the deployment on GitHub after reading the run summary: the summary prints the same digest in full`. Exit 0.
- Behaviour of `dispatch.ts collect <run id> <draft>`: `gh run view <id> -R <gate repo> --json status,conclusion`; when the run is not completed print `run <id> is <status>` and exit 11; else `gh run download <id> -R <gate repo> -n apply-state -D <draft>/.review-run-<id>` (a folder that `git status` shows as untracked and that the script adds to no commit) and read `<draft>/.review/applied.json`. When its `state` is `done` print `done` and exit 0. Otherwise print `stopped on a budget or a rate limit: run dispatch.ts again with --resume-run <id>; the journal stays in the run's artifact and is committed nowhere` and, when the file has a `resumeAt`, `after <resumeAt>`, else `after about an hour`, and exit 10. A run that the owner rejected (conclusion `cancelled` or `failure` with no artifact) prints `no apply-state: the run did not apply` and exits 12.
- `git`, `gh` and `taskrock` are resolved from `PATH`, and the script prints the absolute path of each before step 4 (they are the agent's own tools and none of them holds a write credential). The script reads no file of credentials and sets no token in any child process.
- Tests, `dispatch.test.ts` (`bun test`), with fake executables named `git`, `gh` and `taskrock` in a temporary folder at the front of `PATH` that record their arguments and environment: `refuses_an_ambient_token` (exit 3, no executable ran); `a_dirty_draft_is_refused` (exit 2, the fake `gh` never ran); `an_unpushed_head_is_refused` (exit 2); `the_digest_is_printed_before_the_dispatch` (the output holds `digest ` and 64 characters before the fake `gh` got `workflow run`); `a_dry_run_flag_never_dispatches` (`taskrock` ran twice, `gh` never); `the_dispatch_names_the_pushed_commit_and_main` (the fake `gh` got `workflow run taskrock-apply.yml -R ChainArgos/taskrock-gate --ref main -f commit=<sha> -f draft=<path> -f plan=<id> -f digest=<64 hex> -f max_create=450` and no `resume_run`); `resume_run_is_passed_as_a_number` (`--resume-run 123` adds `-f resume_run=123`; `--resume-run x` exits 2 and `gh` never ran); `no_session_dispatches_with_a_key` (the fake `gh` never got `workflow run`, the fake launcher got `dispatch taskrock-apply.yml -R ChainArgos/taskrock-gate --ref main -f commit=<sha> ...`, and `--dispatch-token-stdin` is an unknown flag that exits 2); `a_host_with_a_login_is_refused` (a fake launcher whose `check-host` exits 1 makes the script exit 3 with no `gh` run); `collect_adds_nothing_to_git` (after `collect` the fake `git` was asked only to read); `collect_exits_0_when_done_and_10_when_stopped` (a fake download that writes `applied.json` with each `state`; the second case prints the rerun line with `--resume-run` and `resumeAt`); `collect_of_a_rejected_run_exits_12`.
- Docs: one paragraph in the README of the plugin repository that says what the script does and that the credential is created by the owner and lives only in the Environment `taskrock-apply` of the gate repository, and that no session holds a dispatch key: the launcher starts the run (review round 6c).

## Steps

1. Write the failing tests with the fake executables.
2. Write `dispatch.ts`.
3. Add the changelog bullet and the README paragraph.
4. Run the Done when commands.
5. List in the pull request each mutation and the test it turned red: dispatch without the dry run; accept an ambient token; dispatch an unpushed head; dispatch another ref than `main`; print the digest after the dispatch; hold a dispatch key or call `gh workflow run` itself; commit the downloaded journal.

## Done when

- [ ] `bun test plugins/taskrock/skills/taskrock-plan/scripts/dispatch.test.ts` exits 0 and its summary has `12 pass` and `0 fail`
- [ ] `env GH_TOKEN=x bun plugins/taskrock/skills/taskrock-plan/scripts/dispatch.ts crates >/dev/null 2>&1; test $? -eq 3` exits 0
- [ ] `bun plugins/taskrock/skills/taskrock-plan/scripts/dispatch.ts 2>&1 | grep -c '^usage: dispatch.ts'` prints `2`
- [ ] `grep -rn 'o[p] run\|biom[e]tric\|apply\.e[n]v\|ghp_\|github_pat_' plugins/taskrock/skills/taskrock-plan/scripts` exits 1 with no output
- [ ] `mise run check` exits 0

## Out of scope

- The workflow itself (task `The apply workflow`) and creating the Apps and the Environment (the owner task `Create the apply credential`).
- The text of `SKILL.md` (the next task).
- Minting a token, in the script or anywhere else on the agent's machine.

## Capabilities

Declared in the plan and approved with this draft's digest. A builder session gets the service-account token of each vault under `credentials` and no other, and writes outside a pull request only through the protected workflow named in `external_writes`; the launcher reads this block from the approved commit, never from the issue text.

```toml
credentials = ["agent-github-dispatch"]
external_writes = []
grants = ["cred-github-app-dispatch-chainargos:actions:write"]
denies = ["github-issues:write"]
owner_login = false
admin_scope = false
risk = ["credentials"]
```
