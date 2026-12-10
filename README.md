# taskrock

GitHub is the only place work lives: issues, projects and pull requests. `taskrock` holds only what is hard, almost impossible or not convenient with the `gh` command.

## Install

```toml
# mise.toml
[tools]
"cargo:https://github.com/tailrocks/taskrock" = { version = "tag:v0.5.2", crate = "taskrock" }
```

The tool needs Rust 1.100.0 or newer.

The skills are the plugin `taskrock` in [tailrocks/taskrock-plugins](https://github.com/tailrocks/taskrock-plugins). That repository is its own marketplace for Claude Code, Codex, Grok Build, Muse Code and Antigravity. Its [installation guide](https://github.com/tailrocks/taskrock-plugins/blob/main/docs/installation.md) has the commands for each agent. For Claude Code:

```sh
claude plugin marketplace add tailrocks/taskrock-plugins
claude plugin install taskrock@taskrock --scope user
```

Install the skills only as a plugin. Do not copy skill folders by hand. Remove the old plugin `tailrocks-taskrock-skills` and old copies named `taskrock-*` from `~/.agents/skills` and `~/.claude/skills`.

## Set up an account

Run it once for each organization. The setup reads one file, `taskrock.toml`, that describes how the organization works. It creates only what is missing, so it is safe to run again.

A minimal `taskrock.toml`, saved in the repository `<owner>/.github`. It lists the five required issue types, here with the default formats:

```toml
version = 1

[routing]
runtimes = ["claude"]

[[routing.subagent]]
name     = "builder"
runtimes = ["claude"]
can      = ["build", "review"]

[[routing.model]]
name     = "claude-sonnet-5-5"
runtimes = ["claude"]
efforts  = ["low", "medium", "high"]
use      = "The default builder."

[[issue_type]]
name      = "Initiative"
file      = ["Outcome", "Why", "Not yet specified", "Out of scope", "Done when"]
build     = ["Outcome", "Why", "Not yet specified", "Out of scope", "Done when"]
checklist = ["Done when"]

[[issue_type]]
name      = "Epic"
file      = ["Outcome", "Decisions already made", "Not yet specified", "Out of scope", "Done when"]
build     = ["Outcome", "Decisions already made", "Not yet specified", "Out of scope", "Done when"]
checklist = ["Done when"]

[[issue_type]]
name      = "Task"
file      = ["Outcome", "Decisions already made", "Steps", "Done when", "Out of scope"]
build     = ["Outcome", "Decisions already made", "Steps", "Done when", "Out of scope"]
checklist = ["Done when"]

[[issue_type]]
name      = "Bug"
file      = ["What happens", "Expected", "How to reproduce", "Environment"]
build     = ["What happens", "Expected", "How to reproduce", "Environment", "Cause",
             "Decisions already made", "Steps", "Done when", "Out of scope"]
checklist = ["Done when"]

[[issue_type]]
name      = "Feature"
file      = ["Problem", "Proposed behavior", "Workaround today"]
build     = ["Problem", "Proposed behavior", "Workaround today",
             "Decisions already made", "Steps", "Done when", "Out of scope"]
checklist = ["Done when"]

[[project]]
key   = "main"
title = "Main"
kind  = "delivery"
repos = ["my-repo"]
```

Check the file, see what would change, then make the change:

```sh
taskrock check taskrock.toml
taskrock setup <owner> --dry-run
taskrock setup <owner>
```

`taskrock setup <owner> --file taskrock.toml` reads a local copy. [docs/setup.md](docs/setup.md) describes the file, the issue types, the kinds of project and each step of the setup.

## Use

The owner works in three ways, each through a skill of the plugin `taskrock`. Always name the skill, so that the agent does not pick another one:

| Agent | Plan | Build one task | Build an initiative, epic or project |
| --- | --- | --- | --- |
| Claude Code | `/taskrock:taskrock-plan` | `/taskrock:taskrock-issue <link>` | `/taskrock:taskrock-goal <link>`, or `/goal /taskrock:taskrock-goal <link>` |
| Codex | `$taskrock:taskrock-plan` | `$taskrock:taskrock-issue <link>` | `$taskrock:taskrock-goal <link>` |
| Grok Build, Muse Code, Antigravity | `/taskrock-plan` | `/taskrock-issue <link>` | `/taskrock-goal <link>` |
| Any agent | "use the skill taskrock-plan" | "use the skill taskrock-issue with `<link>`" | "use the skill taskrock-goal with `<link>`" |

## Commands

| Command | Description |
| --- | --- |
| `check` | Check a draft or a `taskrock.toml` file against the rules. Uses no network. `--config <file>` reads the issue formats from a config file. `--coverage` prints a read-only report on a draft |
| `apply` | Create the plan of a draft on GitHub. `parent` and `blocked_by` in a draft may be a full issue link to an issue that already exists, so one step files a Bug under an existing epic. `milestone` in `plan.toml` sets a milestone on every created issue |
| `ready` | List the tasks that can start now, and the issues waiting in Triage. `--json` prints them as a `triage` list. With an issue link it also lists the open issues of the link's milestone that have no parent, under `LOOSE` and as a `loose` list. `--stacked` also lists a task whose blockers' pull requests are open, with the branch to start from |
| `claim` | Take a task. `--stacked` starts it from the branch of its blocker's open pull request |
| `release` | Give a task back. `--note <file>` posts a handoff comment first |
| `setup` | Make GitHub match the `taskrock.toml` of an organization. `--file <path>` reads a local copy, `--dry-run` changes nothing |
| `template` | Print an empty body with the file sections of an issue type |
| `edit` | Replace the body of an issue after checking it against its type. `--replan` allows a change to the frozen sections |
| `pr restack` | Rebase a retargeted pull request on the default branch in a private repository, verify every commit with `range-diff` and raw commit patches, then push with a force-with-lease. Pass `--onto-from <sha>` for the old parent head: the full 40- or 64-character lowercase id of a commit (not a tag, tree or blob) that is an ancestor of the pull request head and whose changes the default branch already has. A head that is already on the default branch is a no-op. Refuses a missing or malformed parent SHA (`check_object_id`), a failure to read pull request metadata from GitHub, a non-open or fork pull request, a pull request that does not target the default branch, Git older than 2.41 (`refuse_old_git`), no token from `gh auth token`, a shallow repository, or an alternate object directory inside a work tree, a primary `objects` directory that is a link or resolves elsewhere (`landing::check`, which compares canonical paths), or an `objects/info/alternates` file with a NUL, a carriage return, a quoted line, a line with leading or trailing whitespace or a byte that is not UTF-8 (`Alternates::read`, which parses the file once, as Git reads it, into the only type containment takes), a `.git` that is not a directory or a plain `gitdir: <path>` file, a `commondir` or linked-tree `gitdir` record that is not one line naming a path, or a `worktrees` directory that cannot be read (`Roots::discover`), a committer identity that is not UTF-8 or has no name or email (`RealGit::identity`), or an identity key or include directive that Git read from a config file inside a work tree of the pull request's repository (`identity::check`, `Roots::may_set_identity`), a head that moved since GitHub reported it, an `--onto-from` that is not an ancestor of the head, merges in the replay range, an `--onto-from` that `git merge-tree --write-tree` cannot merge into the default branch cleanly or whose merge changes its files, because the commits up to it would be lost (`range::check`; a parent that the default branch changed again or reverted is restacked by hand), or a linked work tree of a Git directory not named `.git` and not bare, whose main work tree is unknown, in which case a `git` from a work tree of that repository is not run at all (`layout::check_main_tree`). Threat model: work-tree content is hostile and the operator's `.git` metadata and environment are trusted. They are validated defensively, but restack makes no claim against a writer of `.git`. Two residuals follow from that and are accepted: the primary store is wherever `commondir` points, and the alternates check is not repeated before each Git spawn, so a concurrent rewrite of the file is not seen. The pull request metadata is read with `gh api --hostname github.com` (`snapshot::pull`), so `GH_HOST` cannot move it. The printed update hint names the head branch in single quotes and moves it only while it still equals the old head (`update_hint`). Fetch and push go only over HTTPS to `https://github.com/<owner>/<repo>.git`, derived from the pull request link, with the token of `gh auth token --hostname github.com` sent for that URL only and redirects off; `origin` and its push URLs are never read. No system or global Git config and no repository setting reaches fetch, push or the rebase except `user.name` and `user.email`, taken from `git var GIT_COMMITTER_IDENT`. So restack ignores a config `http.proxy`, `http.sslCAInfo` or `http.sslVerify`, any `credential.helper` (gh's included), `url.*.insteadOf`, ssh remotes and `core.sshCommand`: set a proxy with `HTTPS_PROXY`, `https_proxy`, `ALL_PROXY` or `all_proxy` (an `http`, `https`, `socks4`, `socks4a`, `socks5` or `socks5h` URL), and a CA bundle with `GIT_SSL_CAINFO` or `SSL_CERT_FILE`. A path variable, `PATH` entry, `git` or `gh` inside the work tree (or any enclosing checkout, linked worktree, the main work tree or the common Git directory, compared by device and inode) is refused before the first spawn (`seal_path`, `find_in`, `Sealed::with_roots`). Restack finds the repository itself (the first `.git` from the current directory up) and never reads its `core.worktree`, so a `git` or `gh` that you put on your own `PATH` outside those directories runs and receives the token, wherever the repository's config points. Hooks, filters, merge drivers and attributes from the repository or the pull request's tree never run, and the work tree, index and local branch are never changed; the command prints how to update the local branch. Git never runs `for-each-ref` in the operator's repository during the fetch and starts no background maintenance. A changed `range-diff` pair or raw commit patch, or a failed fetch, rebase or push, prevents the push; a changed pair or patch prints the `range-diff` pairs; a failed fetch or push shows Git's own error with the token removed. |

## Documentation

The folder [`docs/`](docs/README.md) explains [why taskrock exists](docs/why.md), its [design](docs/design.md) with the options that were rejected, the [setup](docs/setup.md) of an organization, its [structure](docs/structure.md), a [comparison](docs/comparison.md) with the projects that were studied, and the [facts proven by test](docs/facts.md).

## Develop

Run the full check on Linux (x64 or ARM64) or macOS on Apple silicon. The
required `mr-boxington` cargo wrapper has no Intel macOS build. Intel macOS
is a Rust compilation target in [`rust-toolchain.toml`](rust-toolchain.toml).

```sh
mise install --locked
mise run check
```

The `mise run deny` task also supports Windows x64. Run it on a listed host
to use the pinned Cargo Deny release.

## License

Apache-2.0. See [LICENSE](LICENSE).
