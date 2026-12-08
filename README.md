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
| `pr restack` | Rebase a retargeted pull request on the default branch, verify every commit with `range-diff`, then push with a force-with-lease. Pass `--onto-from <sha>` for the old parent head. Refuses a missing parent SHA, a failure to read pull request metadata from GitHub, a non-open or fork pull request, a dirty tree, a branch or `origin` mismatch, or merges in the replay range. It also refuses hidden tracked edits (including nested submodules), changed paths that are absolute, empty, contain backslashes, empty path components or `..` components, or contain Windows-invalid components (a colon, a trailing dot or space, or a reserved device name: `CON`, `PRN`, `AUX`, `NUL`, `COM1`–`COM9` or `LPT1`–`LPT9`, case-insensitive and before the first dot), ignored-file collisions (including configured case and Latin-1 NFC/NFD overlaps), submodule edits or gitlink type changes (including merges), and symlink type changes overlapping replayed paths. Malformed or unreadable Git output (raw diff records, modes, object IDs or statuses) is refused. A failed `rev-parse --show-toplevel`, or an empty or non-absolute repository root, is refused; a required Git command that cannot start or succeeds with invalid or empty required output is also refused. If a changed submodule has ignored files but the target branch has no gitlink for it, restack refuses because it cannot compare those files. A changed submodule is also refused when its old or target commit is unavailable locally, or the old-to-target path diff fails, even if it has no ignored files. Directory renames are disabled. Fetch, rebase, abort, push and rollback reset run with hooks disabled; push disables tag following and submodule recursion and uses a lease. A changed `range-diff` pair or raw commit patch prevents the push; failed rebase, verification rollback or push is reported, including when restoration fails. Any failure to read pull request metadata from GitHub or to run or parse a Git command aborts the restack before anything is pushed. |

During restack, `refuse_ignored_collisions` refuses ignored paths that equal, contain or are contained by changed paths, including any ignored `<path>~…` file/directory conflict-side name derived from file/directory transitions in changed paths between the old head and the target. It compares exact names, ASCII case-folded names when `core.ignorecase` is true, and NFC/NFD spellings of Latin-1 accented letters when either `core.ignorecase` or `core.precomposeunicode` is true. Names with different letters remain distinct. `refuse_changed_submodule_edits` refuses modified or untracked non-ignored files in changed submodules. It refuses ignored files only when they overlap a path changed between the submodule's old and target commits. It also refuses if either the old or target commit is unavailable locally, or if their path diff fails, regardless of whether ignored files exist. The `pr restack` row above lists the other preflight, replay and verification refusals.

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
