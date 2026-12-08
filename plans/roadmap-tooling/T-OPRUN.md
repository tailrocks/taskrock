+++
key = "T-OPRUN"
title = "`apply.ts`: dry run with the agent's login, then `op run` with the credential"
type = "Task"
parent = "E-SKILL"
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

The skill `taskrock-plan` applies a plan with one script, `plugins/taskrock/skills/taskrock-plan/scripts/apply.ts`, that never holds the GitHub credential itself. It refuses to run when an ambient token is set, dry-runs with the agent's read-only login, prints the plan digest, and then runs `taskrock apply` inside `op run --env-file`, so 1Password asks for the owner's biometric and the credential lives only in that child process. This is the control that the owner's approval means something (task `Create the apply credential`); the receipt and the marks are the second layer.

## Decisions already made

- Files of `tailrocks/taskrock-plugins`, exactly: `plugins/taskrock/skills/taskrock-plan/scripts/apply.ts`, `plugins/taskrock/skills/taskrock-plan/scripts/apply.test.ts`, `plugins/taskrock/skills/taskrock-plan/scripts/apply.env.example` (the line `GH_TOKEN=op://<vault>/taskrock-apply/credential`, a reference and not a secret) and `CHANGELOG.md` (one bullet under the next heading). The script is strict TypeScript for Bun. `SKILL.md` is edited by the task `taskrock-plan: the large-plan path` (it waits for this one), not here.
- Usage: `bun apply.ts <draft folder> [<taskrock apply flags>...]`. The env file is `$TASKROCK_APPLY_ENV` or `~/.config/taskrock/apply.env`. A missing draft argument or a missing env file prints one line and exits 2.
- Behaviour, in this order:
  1. When `GH_TOKEN` or `GITHUB_TOKEN` is set in the environment, print `an ambient GitHub token is set: the apply credential must come only from op run; unset it` and exit 3. Nothing runs.
  2. Run `taskrock check <draft> --json` and read `plan.digest`; run `taskrock apply <draft> <flags> --dry-run` with the current environment (the read-only login) and print its output. Print `digest <first 8 hex characters of the digest>` and `Unlock 1Password only if the prompt matches this run`.
  3. When the flags already contain `--dry-run`, stop here with the exit code of the dry run.
  4. Otherwise run `op run --env-file <env file> -- taskrock apply <draft> <flags>` with inherited standard streams and exit with the code of `taskrock apply`. On exit code 10, print `stopped on a budget or a rate limit: run the same command again` and, when `<draft>/.review/applied.json` has a `resumeAt`, `after <resumeAt>`; else `after about an hour`.
  Each rerun is a new `op run`, so a new 1Password prompt unless the owner's session is still unlocked.
- The script resolves `op` and `taskrock` from `PATH` (they are the owner's tools on the owner's machine) and prints the absolute path of each before step 4.
- Tests, `apply.test.ts` (`bun test`), with fake executables named `op` and `taskrock` in a temporary folder at the front of `PATH` that record their arguments and environment: `refuses_an_ambient_token` (exit 3, neither executable ran); `a_dry_run_never_calls_op` (`--dry-run` in the flags: `taskrock` ran twice, `op` never); `a_real_run_goes_through_op_run_with_the_env_file` (the fake `op` got `run --env-file <file> -- taskrock apply <draft> ...` and the fake `taskrock` of the dry run did not see `GH_TOKEN`); `the_digest_is_printed_before_op_is_called` (the output holds `digest ` and eight characters before the fake `op` ran); `exit_10_is_passed_through_and_names_the_rerun` (fake `op` exits 10: the script exits 10 and prints the rerun line, with `resumeAt` when the result file has one); `a_missing_env_file_is_a_usage_error` (exit 2).
- Docs: one paragraph in the README of the plugin repository that says what the script does and that the credential is created by the owner (`O-CRED`).

## Steps

1. Write the failing tests with the fake executables.
2. Write `apply.ts` and `apply.env.example`.
3. Add the changelog bullet and the README paragraph.
4. Run the Done when commands.
5. List in the pull request each mutation and the test it turned red: run `taskrock apply` without `op run`; accept an ambient token; skip the dry run; print the digest after the unlock.

## Done when

- [ ] `bun test plugins/taskrock/skills/taskrock-plan/scripts/apply.test.ts` exits 0 and its summary has `6 pass` and `0 fail`
- [ ] `env GH_TOKEN=x bun plugins/taskrock/skills/taskrock-plan/scripts/apply.ts crates >/dev/null 2>&1; test $? -eq 3` exits 0
- [ ] `grep -c 'op://' plugins/taskrock/skills/taskrock-plan/scripts/apply.env.example` prints `1`, and `grep -rn 'ghp_\|github_pat_' plugins/taskrock/skills/taskrock-plan/scripts` exits 1 with no output
- [ ] `mise run check` exits 0

## Out of scope

- Creating the credential and the logins (the owner task `Create the apply credential`).
- The text of `SKILL.md` (the next task).
- Minting tokens from a GitHub App: one run writes to two organizations, and an installation token belongs to one.
