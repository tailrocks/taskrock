+++
key = "T-LAUNCH"
title = "The launcher: hand each builder session only the vault tokens that its approved task declares"
type = "Task"
parent = "E-SKILL"
blocked_by = ["T-QUALITY"]
repo = "tailrocks/taskrock-plugins"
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

A builder session of the roadmap starts through one program, `launch`, that holds the 16 read-only service-account tokens of the ChainArgos plan (07 N4.76) and the keys of the dispatch Apps, hands the session only the tokens of the vaults that its task declares, and holds no login of the owner. The 16-vault design of the ChainArgos plan keeps an agent that reads attacker text (an issue, a web page) away from every purpose-group except its own only if something starts the session with its own tokens and nothing else (review round 6c, A4). Nothing did. This task builds it. The owner installs it in the ChainArgos task `Install the agent launcher and place the 16 service-account tokens` (07 N4.82).

## Decisions already made

- Files of `tailrocks/taskrock-plugins`, exactly: `plugins/taskrock/skills/taskrock-plan/scripts/launch.ts`, `launch.test.ts` and `host-check.ts` in the same folder (strict TypeScript for Bun, no dependency), `plugins/taskrock/skills/taskrock-plan/launcher/rehearsal/launcher-rehearsal.md` and `launcher-empty.md` (two task bodies in the draft format: the first declares `credentials = ["agent-cf"]`, the second declares nothing), and `CHANGELOG.md` (one bullet). The binary that the owner installs is `bun build --compile` of `launch.ts`, released with the plugin; its SHA-256 is in the release notes.
- Two operating-system accounts on the agent host: `ai-launcher` runs `launch`, and `ai-session` runs every builder session. The launcher reads its tokens from an encrypted store that only `ai-launcher` can open (Linux: `systemd-creds` files `/etc/credstore.encrypted/ai-launcher/<vault>.cred`; macOS: keychain items `ai-launcher:<vault>` with the launcher binary as the only allowed application). The session reads none of it. The store holds one token for each vault of `permissions.manifest.json` and none for a vault that the manifest lists under `ownerVaults`.
- `launch run --task <key> --commit <40 hex> -- <command...>`. The launcher (1) refuses unless `check-host` passes; (2) takes the declaration of the task from the `## Capabilities` block of the draft file at that commit of the planning repository, never from a live issue: the commit must be reachable from `main` of the planning repository and must be named by a successful run of `taskrock-apply.yml` of the gate (a run whose title ends with the commit), because the owner approves the whole digest of the draft there; (3) refuses a block that is missing, that is not the one block of its section, that names a vault that is not an agent vault of the manifest, or that differs from `capabilities.toml` at that commit; (4) starts `<command>` as `ai-session` with exactly these additions to an empty environment: `OP_SA_TOKEN_<VAULT>` for each declared vault (the vault name upper-cased, `-` as `_`), `AGENT_LAUNCHER` (the path of `launch`), `GH_CONFIG_DIR` (a fresh directory of the launcher with a `hosts.yml` that holds the repository token below and a git credential helper) and the task key. The session's repository token is an installation token of the App of `agent-github`, limited to the one repository of the task, Contents and Pull requests write, one hour; the App key is exported only when the task declares `agent-github`. It sets no `GH_TOKEN`, no `GITHUB_TOKEN` and no `OP_SERVICE_ACCOUNT_TOKEN`, and removes the `GH_CONFIG_DIR` directory when the command ends.
- A vault list in an issue body, an environment variable or a command-line flag is never read: the only input of step 2 is the block of the approved commit. `launch rehearse <launcher-rehearsal|launcher-empty> -- <command...>` is the one mode that reads no approved plan: it takes the declaration from the two fixture files embedded in the binary, and it refuses unless its standard input is a terminal owned by a login that is not `ai-session` (the owner rehearses it by hand in N4.82).
- `launch dispatch <workflow file> -R <repo> --ref main [-f name=value ...]`: allowed only when the task declares `agent-github-dispatch`; the workflow file must be `taskrock-apply.yml`, `issue-writer.yml` or `admin-ops.yml`, the ref `main`, and the repository one of the dispatch Apps' installations (the gate and the two `.github` repositories); the launcher mints the dispatch App's token itself, calls `POST /repos/<repo>/actions/workflows/<file>/dispatches` and nothing else, never prints the token, appends one line `time task key workflow repo inputs-sha256` to `/var/log/ai-launcher/dispatch.log`, and prints the address of the run. No other Actions call exists in the launcher, so no session can cancel a run or delete its logs.
- `launch check-host` (and `host-check.ts`, which it runs) exits 0 only when, for the default configuration directory of the host account and of `ai-session`: `gh auth status` reports no login, `hosts.yml` has no `oauth_token` and no `user`, the keychain holds no `gh:github.com` item (`security find-generic-password` on macOS, `secret-tool lookup` on Linux), `~/.config/op` holds no session and the environment holds no `GH_TOKEN`, `GITHUB_TOKEN` or `OP_SERVICE_ACCOUNT_TOKEN`. It prints four lines `gh: no login`, `hosts.yml: no oauth_token`, `keychain: no gh item`, `env: no token`, or the line of each failed check without any value, and exits 1 on any failure. `launch run` and `launch dispatch` call it first.
- Tests, `launch.test.ts` with fake `gh`, `op`, `security` and `systemd-creds` executables and a temporary store: `a_task_gets_only_its_declared_vault` (two vaults declared: exactly two `OP_SA_TOKEN_` variables and the right ones); `a_task_with_no_vault_gets_none`; `an_undeclared_vault_cannot_be_read` (the fake `op` answers only the token it was given: a read of another vault with the session's variables fails); `a_vault_named_in_an_issue_body_is_ignored` (the body is passed as an argument, a file and an environment variable; none changes the set); `an_owner_vault_in_a_block_is_refused`; `a_block_that_differs_from_capabilities_toml_is_refused`; `a_commit_with_no_successful_apply_run_is_refused`; `a_commit_not_reachable_from_main_is_refused`; `the_app_key_is_exported_only_when_agent_github_is_declared`; `the_repository_token_names_one_repository`; `gh_config_dir_is_removed_at_the_end`; `dispatch_refuses_any_workflow_but_the_three` and `dispatch_calls_only_the_dispatches_endpoint`; `check_host_fails_on_each_of_the_five_places` (one test case per place: a `gh` login, an `oauth_token`, a keychain item, an `op` session, an environment token) and `check_host_prints_no_value`; `rehearse_refuses_without_a_terminal`.
- Docs: one paragraph in the README of the plugin repository that says where the tokens live, who can read them, that the vault list comes from the approved plan, and the two accounts.

## Steps

1. Write the failing tests with the fake executables.
2. Write `launch.ts` and `host-check.ts`.
3. Write the two rehearsal fixtures and embed them.
4. Add the changelog bullet and the README paragraph.
5. Run the Done when commands.
6. List in the pull request each mutation and the test it turned red: hand out every token; read the vault list from a body; export the App key for every task; skip the main-reachability check; skip `check-host`; add an Actions call other than a dispatch.

## Done when

- [ ] `bun test plugins/taskrock/skills/taskrock-plan/scripts/launch.test.ts` exits 0 and its summary has `0 fail`
- [ ] `grep -c "check_host_fails_on_each_of_the_five_places\|a_vault_named_in_an_issue_body_is_ignored\|an_undeclared_vault_cannot_be_read" plugins/taskrock/skills/taskrock-plan/scripts/launch.test.ts` prints `3`
- [ ] `grep -rn 'OP_SERVICE_ACCOUNT_TOKEN\|GH_TOKEN\|ghp_\|github_pat_' plugins/taskrock/skills/taskrock-plan/scripts/launch.ts | grep -v 'delete env\|unset\|refuse' | wc -l | tr -d ' '` prints `0` (the launcher sets none of them in a session)
- [ ] `grep -rn 'actions/runs\|cancel\|logs' plugins/taskrock/skills/taskrock-plan/scripts/launch.ts | wc -l | tr -d ' '` prints `0` (no call other than a dispatch)
- [ ] `mise run check` exits 0

## Out of scope

- Creating the vaults, the service accounts and the two accounts of the host, and storing the tokens (the ChainArgos task 07 N4.82, an owner task).
- The apply workflow and `dispatch.ts` (the tasks `The apply workflow` and `dispatch.ts`), which call this program.

## Capabilities

Declared in the plan and approved with this draft's digest. A builder session gets the service-account token of each vault under `credentials` and no other, and writes outside a pull request only through the protected workflow named in `external_writes`; the launcher reads this block from the approved commit, never from the issue text.

```toml
credentials = []
external_writes = []
grants = ["cred-github-app-chainargos:pull_requests:write"]
denies = ["github-issues:write", "vault:agent-github", "vault:agent-github-dispatch"]
owner_login = false
admin_scope = false
risk = ["credentials"]
```
