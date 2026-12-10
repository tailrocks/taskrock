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
| `pr restack` | Rebase a pull request whose parent was squash-merged onto the default branch and push it with a lease. `--onto-from <sha>` names the old parent. See [`pr restack`](#pr-restack) |

### `pr restack`

`taskrock pr restack <pull request> --onto-from <sha>` replays `<sha>..head` onto the default branch in a private repository and pushes the pull request branch with a force-with-lease. `<sha>` is the last commit of the merged parent that the pull request holds, usually the head the parent had when it was merged.

- **The pushed commits are not signed.** The private repository gets only `user.name` and `user.email` (`RealGit::identity`), so a branch rule that requires signed commits rejects the push.
- **The work tree, index and local branches never change.** The command prints how to update the local branch, with the branch name in single quotes and only while it still equals the old head (`update_hint`).
- **No-op.** A head that already has the default branch as an ancestor is printed and left alone, but only when a merged pull request holds `<sha>` (`Landed::check_parent`) and no commit of `default..head` is in one (`Landed::check_kept`). So a head that "Update branch" merged the default branch into, with the parent's commits still there, is refused. A rerun after the push is a no-op until the default branch moves again; after that it is refused, because the restacked head no longer holds `<sha>` (`range::check_replay`).

It refuses, and pushes nothing, when:

- `--onto-from` is missing or is not a full 40- or 64-character lowercase hex id (`run`, `check_object_id`);
- GitHub cannot be read (`snapshot::pull`, `Landed::pulls`);
- the pull request is closed or merged, comes from a fork, or does not target the default branch (`check_pull`);
- Git is older than 2.41 (`refuse_old_git`);
- `gh auth token` prints anything but one word of `[A-Za-z0-9_.-]` (`Token::parse`);
- the fetched head is not the head GitHub reported (`fetched_head`);
- `--onto-from` is a tag, tree or blob (`range::check_commit`);
- the head is behind the default branch and `--onto-from` is not an ancestor of it, or `<sha>..head` holds a merge commit (`range::check_replay`);
- no pull request that was merged into the default branch holds `--onto-from`: GitHub must list it for the commit, and the commit must be in its `refs/pull/<n>/head`, which restack fetches (`Landed::check_parent`). So a commit of your own pull request is never dropped. A parent that was force-pushed after the pull request branched from it is restacked by hand;
- a commit that restack would keep is already on the default branch, or GitHub lists it in a pull request that was merged into the default branch (`Landed::check_kept`, one request for each kept commit). So an earlier commit of the parent, or the fork point, never republishes what landed, also after a revert;
- `git merge-tree --write-tree` cannot merge `--onto-from` into the default branch cleanly, or the merge changes its files (`range::check_dropped`). A parent that the default branch changed again or reverted is restacked by hand;
- the rebase fails, a `range-diff` pair is not `=` (`equal_pairs`) or a raw commit patch changed (`same_commit_patches`); the pairs are printed (`replay`);
- the fetch or the push fails; Git's own error is shown with the token removed (`Remote::redact`).

It also refuses a repository or environment it cannot trust:

- a shallow repository, a primary `objects` directory that is a link or resolves elsewhere, or an alternate object directory inside a work tree (`landing::check`, which compares canonical paths);
- an `objects/info/alternates` file with a NUL, a carriage return, a quoted line, a line with leading or trailing whitespace or a byte that is not UTF-8 (`Alternates::read`);
- a `.git` that is not a directory or a plain `gitdir: <path>` file, a `commondir` or linked-tree `gitdir` record that is not one line naming a path, or a `worktrees` directory that cannot be read (`Roots::discover`);
- a linked work tree of a Git directory that is not named `.git` and not bare, whose main work tree is unknown; a `git` from a work tree of that repository is then not run at all (`layout::check_main_tree`);
- a committer identity that is not UTF-8 or has no name or email (`RealGit::identity`), or an identity key or include directive that Git read from a config file inside a work tree of the pull request's repository (`identity::check`, `Roots::may_set_identity`);
- a path variable, `PATH` entry, `git` or `gh` inside the work tree, an enclosing checkout, a linked work tree, the main work tree or the common Git directory, compared by device and inode, before the first spawn (`seal_path`, `find_in`, `Sealed::with_roots`).

What it reads and trusts:

- Fetch and push go only over HTTPS to `https://github.com/<owner>/<repo>.git`, derived from the pull request link, with the token of `gh auth token --hostname github.com` sent for that URL only and redirects off (`Remote::settings`). `origin` and its push URLs are never read. Every API read names `github.com`, so `GH_HOST` cannot move it.
- No system or global Git config and no repository setting reaches fetch, push or the rebase except `user.name` and `user.email`, taken from `git var GIT_COMMITTER_IDENT`. So restack ignores a config `http.proxy`, `http.sslCAInfo` or `http.sslVerify`, any `credential.helper` (gh's included), `url.*.insteadOf`, ssh remotes and `core.sshCommand`. Set a proxy with `HTTPS_PROXY`, `https_proxy`, `ALL_PROXY` or `all_proxy` (an `http`, `https`, `socks4`, `socks4a`, `socks5` or `socks5h` URL), and a CA bundle with `GIT_SSL_CAINFO` or `SSL_CERT_FILE` (`check_values`).
- Hooks, filters, merge drivers and attributes from the repository or the pull request's tree never run. Git never runs `for-each-ref` in the operator's repository during the fetch and starts no background maintenance.
- Restack finds the repository itself (the first `.git` from the current directory up) and never reads its `core.worktree`. So a `git` or `gh` that you put on your own `PATH` outside the directories above runs and receives the token, wherever the repository's config points.
- Threat model: work-tree content is hostile; the operator's `.git` metadata and environment are trusted. They are validated defensively, but restack makes no claim against a writer of `.git`. Two residuals follow and are accepted: the primary store is wherever `commondir` points, and the alternates check is not repeated before each Git spawn, so a concurrent rewrite of the file is not seen.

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
