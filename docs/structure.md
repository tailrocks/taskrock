# Structure

taskrock is one Rust crate at `crates/taskrock`. It holds a library and the `taskrock` command line. The agent skills that call the command live in a second repository, `tailrocks/taskrock-plugins`, and the GitHub organization holds the issue types, fields and projects that the command reads and writes. The command makes the organization match one config file, as [setup](setup.md) describes. This page shows where each part lives and how one piece of work moves through them. It describes version 0.2.1 as of 2026-12.

## The parts

| Part | Where it lives | What it holds |
|---|---|---|
| The command | `tailrocks/taskrock`, crate `crates/taskrock` | The `taskrock` binary and its library. It has the commands `check`, `apply`, `ready`, `claim`, `release`, `setup`, `template`, `edit` and `pr`. The `pr` command has the subcommands `status`, `threads` and `merge`. |
| The skills | `tailrocks/taskrock-plugins`, folder `plugins/taskrock/skills/` | Five skills: `taskrock-plan`, `taskrock-issue`, `taskrock-goal`, `taskrock-triage` and `taskrock-setup`. Each skill has a `SKILL.md` file. The plugin also holds one manifest for each of the five agent CLIs. |
| The marketplace | `tailrocks/taskrock-plugins`, files `.claude-plugin/marketplace.json` and `.agents/plugins/marketplace.json` | The catalog that lists the plugin `taskrock` by its local path. Claude Code and Grok Build read the first file, Codex and Muse Code the second. Antigravity installs the plugin folder from a clone. |
| The config | `<owner>/.github/taskrock.toml` | The routing blocks, the issue formats, the projects with their repositories, workflows and shared milestones, of one organization. The views of each kind of project are fixed by the tool. |
| The organization setup | `taskrock setup <owner>` | Creates the missing issue types, the eight routing fields, the projects with their views, columns, links, milestones and workflows, from the config. It needs no browser and copies no project. |
| The projects | The projects of the GitHub organization | The items of the plans, with the `Status` and `Parent issue` fields that taskrock reads and sets. A delivery project holds the work. A portfolio project holds the initiatives. |
| The sandbox | `tailrocks/taskrock-sandbox` | The repository that the live tests use. |

## How the parts work together

1. The owner sets up the organization once: `taskrock setup <owner> --dry-run`, then `taskrock setup <owner>`. Then the owner explains the work to an agent and starts the `taskrock-plan` skill. The skill writes a draft folder: a `plan.toml` file and one Markdown file for each issue.
2. The skill runs `taskrock check <folder>` until the check prints `OK`. It then runs `taskrock apply <folder> --dry-run` and `taskrock apply <folder>`. The apply step creates the issues with their parents, routing fields, milestones, blockers and project items. A bug or a feature that is a report goes to Triage and every other issue to Todo. A second run creates nothing twice.
3. The `taskrock-goal` skill runs `taskrock ready <link> --json` to list the tasks that can start now. For each one it runs `taskrock claim <task link>`. The claim creates the branch `feat/issue-<number>` and sets the task to `In Progress`.
4. A builder, which runs the `taskrock-issue` skill, builds the task by its Steps and opens a pull request. The body of the pull request has `Closes #<number>`. When the task is wrong, the builder runs `taskrock release <link>` and gives the task back, with `--note` to leave a handoff comment. A body change goes through `taskrock edit`.
5. A reviewer runs the `Done when` commands again and answers PASS or FAIL. The manager posts the verdict as a review of the pull request and merges it when the checks pass. Then it closes each parent whose sub-issues are all closed.

The rules of the agents are in [AGENTS.md](../AGENTS.md). The reasons for this split are in [design](design.md).

## The crate

The workspace has one member, `crates/taskrock`. The file `src/main.rs` only parses the arguments with clap and calls `taskrock::run`. The library in `src/lib.rs` holds the logic. Its `run` function matches each command and calls the module that does it.

| Module | File or folder | What it does |
|---|---|---|
| `cli` | `src/cli.rs` | The clap types `Cli` and `Command`. There is one variant for each command. |
| `config` | `src/config.rs`, `src/config/` | The config of an organization. `config::parse` reads a file, `config::check` checks it offline and is the command `check <file>`, and `config::load` reads `<owner>/.github/taskrock.toml` and falls back to `config::default` when the file is missing. |
| `format` | `src/format.rs` | The sections of an issue body. `format::section` reads one, `format::problems` checks a body against a format, and `format::bare_numbers` finds a bare `#123`. |
| `draft` | `src/draft.rs`, `src/draft/` | The draft in memory: `Plan`, `DraftIssue` and `Draft`. `draft::parse::read` reads a folder. `draft::check::check` checks it against the rules and the formats of a config, and `draft::check::run` is the command. Its children are `graph` and `body`. `draft::coverage` is the read-only report of `check --coverage`. |
| `apply` | `src/apply.rs`, `src/apply/` | Creates the issues of a draft on GitHub. Its children are `blockers`, `create`, `existing`, `fields`, `marker`, `milestones`, `project`, `status` and `portfolio`. `status` sets Triage or Todo, and `portfolio` adds the initiatives to the portfolio project. |
| `ready` | `src/ready.rs`, `src/ready/body.rs` | Sorts the open tasks into the ready, waiting on owner, in progress and blocked groups, and lists the problems of the plan. `body` reads the bodies, checks the build sections and finds the files that two tasks name. |
| `stack` | `src/stack.rs` | Decides where a stacked task starts. `stack::base` reads the open blockers of a task and the open pull request of each blocker's branch, and returns the top blocker of their one stack as a `Stack`, or refuses. |
| `claim` | `src/claim.rs` | `claim` creates the branch and sets the task and its open parents to `In Progress`. When the status change fails, it deletes the branch again. `release` sets the task to `Todo` and frees its branch. A branch with no commit ahead of the default branch is deleted. A branch with commits is renamed to `feat/issue-<number>-parked-<time>`, so the work is kept. A parent goes back to `Todo` when none of its children is in progress or done. `claim` refuses a task whose body breaks its build sections. `claim_stacked`, in `src/claim/stacked.rs`, starts the branch from the branch of the top open blocker, posts the stacked comment, and deletes the branch and the comment again when the status change fails. |
| `handoff` | `src/handoff.rs` | Posts the note of `release --note` as a comment. |
| `setup` | `src/setup.rs`, `src/setup/` | `taskrock setup`. `setup::run` reads the config and calls one module for each step, in order: `types`, `fields`, `projects`, `project_fields`, `views`, `repos`, `milestones` and `workflows`. |
| `projects` | `src/projects.rs` | The README marker of a project, the list of the projects of an organization and the kind of a project. |
| `template` | `src/template.rs` | Prints an empty body with the file sections of a type. |
| `edit` | `src/edit.rs` | Replaces the body of an issue after it checks the body against the type and the frozen sections. |
| `pr` | `src/pr.rs`, `src/pr/` | The `taskrock pr` commands. `pr::run` matches each subcommand and calls `status::run`, `threads::run`, `merge::run` or `restack::run`. `snapshot` reads a pull request with six REST reads and one GraphQL query. `status` judges the snapshot into a verdict, and `render` prints it. `threads` replies to and resolves bot threads, with `classify` for who must act on a thread and `severity` for the severity line of a bot comment. `merge` merges a READY pull request. `restack` rebases a retargeted branch in a private repository ([`pr restack`](#pr-restack)). |
| `link` | `src/link.rs` | Parses the links that a person pastes into `IssueLink`, `ProjectLink` and `Link`. It builds the URLs and API paths of each. |
| `fields` | `src/fields.rs` | The eight routing fields in the constant `ROUTING`, and `Routing`, the field values of one issue. |
| `github` | `src/github.rs`, `src/github/items.rs` | The REST helpers `get`, `get_all` (and `get_on`, `get_all_on`, which name the host), `send` and `is_status`. `graphql` posts a GraphQL query and returns its `data`. An `errors` array becomes `Error::GraphQl`, and any other failure of `gh` stays `Error::Gh`. `items` reads the items of a project and sets their status, and `project_of` finds the delivery project of an issue. |
| `gh` | `src/gh.rs`, `src/gh/fake.rs` | The `Gh` trait, `RealGh` that runs the `gh` program, and `FakeGh` for tests. |
| `error` | `src/error.rs` | The `Error` type. A refusal exits with status 3. Every other error exits with status 1. |

### `pr restack`

`restack::run` replays `<--onto-from>..head` onto the default branch and pushes only when every rule holds. The user-facing rules are in the [README](../README.md#pr-restack). Each rule and the function that enforces it, in the order `run` applies them:

- `--onto-from` is a full lowercase hex object id of 40 or 64 characters (`check_object_id`).
- The pull request is open, not from a fork, and targets the default branch (`check_pull`).
- Git is 2.41 (`MIN_GIT`) or newer (`refuse_old_git`). The whole `taskrock` suite passed on Git 2.41.0 before the `landed` proof was added.
- The token is one word of `[A-Za-z0-9_.-]` (`Token::parse`).
- The fetched head is a full hex id and the one GitHub reported (`fetched_head`).
- `--onto-from` is not a tag, tree or blob (`range::check_commit`).
- Unless the head already has the default branch as an ancestor, `--onto-from` is an ancestor of it and the range holds no merge commit (`range::check_replay`).
- The dropped side: a pull request merged into the default branch, listed by `commits/<sha>/pulls`, holds `--onto-from` in its fetched `refs/pull/<n>/head` (`Landed::check_parent`).
- The no-op: a head that has the default branch as an ancestor is left alone when, besides the rules above, no commit of `default..head` is in a merged pull request (`Landed::check_kept`).
- The merge of `--onto-from` into the default branch is clean and leaves its files unchanged (`range::check_dropped`).
- The kept side: no commit of `<--onto-from>..head` is on the default branch or in a pull request merged into it (`Landed::check_kept`).
- After the rebase every `range-diff` pair is `=` (`equal_pairs`) and every commit's raw patch is unchanged (`same_commit_patches`), both in `replay`.
- The push holds a lease on the old head (`rebase::push_args`).
- The update hint quotes the branch name and moves it only while it equals the old head (`update_hint`).

Where the Git side lives:

- `restack/git.rs` keeps every Git call behind the `Git` trait. `query` runs one of a closed set of `Query` reads (version, object format, committer identity, identity config) against the operator's repository, and `run` takes a `Place`. `Token` holds the parsed `gh auth token` and `Remote` the derived `https://github.com/<owner>/<repo>.git` with it.
- `restack/command.rs` (`RealGit`) is the only code that starts Git for a restack. Every process starts in the empty directory and is told its repository with `--git-dir` and `--work-tree` (`init` takes the path), never `-C`. Settings are `GIT_CONFIG_COUNT`/`GIT_CONFIG_KEY_<n>`/`GIT_CONFIG_VALUE_<n>` pairs, never `-c`. A query sees only `PATH`, `HOME`, `XDG_CONFIG_HOME`, `GIT_CONFIG_GLOBAL` and the identity variables (`Sealed::query_command`).
- Every command that takes a revision gets `--end-of-options`, except `checkout --detach`, `range-diff` and `merge-tree`, whose operands are a hex id or start with `refs/`; Git 2.41 rejects the flag after the first two.
- `Place::Private` is a fresh repository under the sealed `TMPDIR` that borrows the operator's objects through `objects/info/alternates`. It reads no system, global, repository or tracked attribute config, so no hook, filter, driver or attribute from the pull request's tree runs, and the operator's repository and work tree are never written. It is removed afterwards.
- `Place::Network(&Remote)` runs fetch and push on that repository with no prompt and exactly four settings (`Remote::settings`): `http.<remote url>.extraHeader` with the token, `http.followRedirects=false`, `core.alternateRefsCommand=exit 0` (so Git never runs `for-each-ref` in the operator's repository) and `maintenance.auto=false`. A failed fetch or push keeps Git's standard error with the token, its header and its base64 replaced (`Remote::redact`).
- `restack/rebase.rs` builds the fetch, rebase and push arguments.
- The private commands get the committer identity of `git var GIT_COMMITTER_IDENT` (UTF-8, with a name and an email) as `user.name` and `user.email` only, so the commits are not signed. Restack never re-derives Git's precedence, trimming or handling of empty values.
- `restack/identity.rs` (`identity::check`) is the single authority on where that identity may come from: every `committer.*`, `user.*` and `include*.path` entry Git read must come from a file (read as bytes) that `Roots::may_set_identity` accepts, which is any file outside every work tree of the pull request's repository, or below `.git` of the deepest such tree that holds it (so a linked work tree placed under another tree's `.git` is not `.git`).

Where the trust boundary lives:

- `restack/untrusted.rs` (`Roots`) is restack's own discovery: the repository is the first `.git` entry from the cwd up (a directory, a symlink to one, or a file that says exactly `gitdir: <path>` naming a directory), followed through `commondir`; anything else is refused before a program runs. It never reads the repository's config, so `core.worktree`, `core.bare` and includes name no root.
- The roots are the work tree, the Git and common directories, the main work tree (the parent of a common directory named `.git`), every linked work tree (a `worktrees` directory or `gitdir` record that cannot be read exactly is refused) and every ancestor of the cwd that holds any `.git` entry, a broken one included. An ancestor that is another repository (a dotfiles repository around the home directory, say) is a root for `PATH`, programs and other values, but not for `HOME`, `XDG_CONFIG_HOME`, `GIT_CONFIG_GLOBAL` or an identity file (`Roots::own`), unless it is the superproject the repository is a submodule of.
- `restack/layout.rs` asks the pinned `git` what the file system does not say. `layout::check_main_tree` refuses a linked work tree of a non-bare repository whose common directory is not named `.git`, because no Git command names its main work tree. `layout::unrelated` keeps a repository around the cwd out of the own roots (`Roots::keep_unrelated`) only when none of its remote URLs, reduced by `layout::key`, equals a remote of the pull request's repository or is a local path into its roots, and fails closed when a remote cannot be read.
- `restack/landing.rs` (`landing::check`) refuses a shallow repository, a primary `objects` directory that is a link or resolves elsewhere, and an alternate object directory inside a work tree.
- `restack/alternates.rs` (`Alternates::read`) parses `objects/info/alternates` once into the only type containment and recursion take, and refuses a NUL, a carriage return, a quoted line, leading or trailing whitespace and a byte that is not UTF-8. `untrusted::is_plain` is the NUL and CR rule it shares with the `.git`, `commondir` and `gitdir` readers.
- `restack/sealed.rs` (`Sealed`) builds the environment once per process from an allowlist of variables, pins `git` and `gh` on its `PATH` and checks everything against the roots before the first spawn. `gh` and `git` share it (`Sealed::process`), `Sealed::clean_up_process` removes its temporary directories, and Git children never see `GH_TOKEN`, `GITHUB_TOKEN`, `GH_*` or `XDG_CONFIG_HOME`. `PATH` entries must be absolute, canonical and outside every root, a directory, CA file or locale path inside a root is refused, and a proxy variable must hold a proxy URL.
- `restack/launch.rs` starts `git` and `gh` through links in a private directory to the canonical files that were checked, so a `PATH` link swapped later is never followed. Every directory a restack makes is mode 0700.
- `restack/program_path.rs` follows every link in a path, a dangling last one included, and calls it inside a root when a directory on that canonical chain has the root's device and inode.
- Threat model (stated in the `pr::restack` module docs): work-tree content is hostile, the operator's `.git` metadata and environment are trusted and validated defensively, and a writer of `.git` is out of scope. That leaves two accepted residuals: a primary store reached through `commondir`, and the unrepeated alternates check. A `git` or `gh` the operator put on their own `PATH` outside the roots runs and receives the token, even in a directory that only a `core.worktree` names.

## How a command reaches GitHub

Take `taskrock ready <link>` as an example.

1. `main.rs` parses the arguments into `cli::Cli` and calls `taskrock::run` with `gh::RealGh::default()`.
2. `lib.rs` matches `Command::Ready` and calls `ready::run`. That function turns the text into a `Link`.
3. `ready::run` reads the project items through `github::items::project_items`. That function reads the REST API through `github::get_all`.
4. `ready::run` then reads the branches whose names start with `feat/issue-` in each repository, so a task that is already claimed is left out.
5. Each read ends in `Gh::run`. `RealGh` starts the `gh` program. When GitHub reports a rate limit, it waits 60 seconds and tries again up to five times.
6. The command returns its text, and `lib.rs` prints it.

The `Gh` trait exists for the tests. `FakeGh` answers each call from a script and keeps a record of the calls, so a test runs without a network. `FakeGh` is compiled into the library and not only for tests, so the files in `crates/taskrock/tests/` can use it.

## The tests

There are three kinds of tests.

- Unit tests sit in `src/<module>/tests.rs`. The parent module declares them with the attribute `#[cfg(test)]`. When a module's `tests.rs` would pass the 150-line cap, its tests move to sibling files named `src/<module>/<name>_tests.rs`. The parent module declares each sibling file with `#[cfg(test)] mod <name>_tests;`. These sibling files exist:
  - `src/apply/links/flow_tests.rs`
  - `src/apply/links/milestone_room_tests.rs`
  - `src/apply/links/milestone_tests.rs`
  - `src/apply/links/order_tests.rs`
  - `src/apply/status/canonical_tests.rs`
  - `src/claim/body_tests.rs`
  - `src/claim/refuse_tests.rs`
  - `src/claim/release_tests.rs`
  - `src/link/case_tests.rs`
  - `src/config/check/codex_tests.rs`
  - `src/draft/check/links_tests.rs`
  - `src/draft/check/root_tests.rs`
  - `src/draft/check/title_tests.rs`
  - `src/github/items/project_tests.rs`
  - `src/link/pull_tests.rs`
  - `src/pr/snapshot/case_tests.rs`
  - `src/pr/snapshot/facts_tests.rs`
  - `src/pr/snapshot/verdict_tests.rs`
  - `src/ready/loose_tests.rs`
  - `src/ready/problems_tests.rs`
  - `src/ready/stacked_tests.rs`
  - `src/ready/triage_tests.rs`
  - `src/scratch/write_tests.rs`
- Unit tests can also sit in a `tests/` folder next to the `tests.rs` of their module. Both layouts are allowed. The `tests.rs` file declares each file of that folder with `mod <name>;`. The parent module declares that `tests.rs` file with `#[cfg(test)] mod tests;`, or with `#[cfg(test)] pub(super) mod tests;` when the tests of sibling modules import from it. These files use the `tests/` folder layout:
  - `src/apply/status/tests/rerun.rs`
  - `src/edit/tests/support.rs`
  - `src/pr/merge/tests/land.rs`
  - `src/pr/merge/tests/retarget.rs`
  - `src/pr/merge/tests/stop.rs`
  - `src/pr/restack/tests.rs`
  - `src/pr/status/evaluate/tests/blockers.rs`
  - `src/pr/status/evaluate/tests/fixtures.rs`
  - `src/pr/status/evaluate/tests/order.rs`
  - `src/pr/status/evaluate/tests/waits.rs`
  - `src/pr/status/render/tests/json.rs`
  - `src/pr/status/workflow/tests/cases.rs`
  - `src/pr/status/workflow/tests/pages.rs`
  - `src/pr/status/workflow/tests/boundary.rs`
  - `src/pr/status/workflow/tests/pinned.rs`
  - `src/pr/restack/tests/guards.rs`
  - `src/pr/restack/tests/push_flags.rs`
  - `src/pr/restack/tests/real_git.rs`
  - `src/pr/restack/tests/hooks.rs`
  - `src/pr/restack/tests/operator_allowlist.rs`
  - `src/pr/restack/tests/operator_proxy.rs`
  - `src/pr/restack/tests/operator_sealed.rs`
  - `src/pr/restack/tests/operator_config.rs`
  - `src/pr/restack/tests/operator_git.rs`
  - `src/pr/restack/tests/operator_env.rs`
  - `src/pr/restack/tests/refs.rs`
  - `src/pr/restack/tests/state.rs`
  - `src/pr/restack/tests/support.rs`
  - `src/pr/restack/tests/review.rs`
  - `src/pr/restack/tests/wrappers.rs`
  - `src/pr/restack/tests/private_repo.rs`
  - `src/pr/restack/tests/env_allowlist.rs`
  - `src/pr/restack/tests/never_written.rs`
  - `src/pr/restack/tests/remote_head.rs`
  - `src/pr/restack/tests/forward_rules.rs`
  - `src/pr/restack/tests/layouts.rs`
  - `src/pr/restack/tests/roots.rs`
  - `src/pr/restack/tests/http_remote.rs`
  - `src/pr/restack/tests/ignored_settings.rs`
  - `src/pr/restack/tests/ignored_twins.rs`
  - `src/pr/restack/tests/token.rs`
  - `src/pr/restack/tests/inode.rs`
  - `src/pr/restack/tests/env_network.rs`
  - `src/pr/restack/tests/onto_kind.rs`
  - `src/pr/restack/tests/forward_keys.rs`
  - `src/pr/restack/tests/resolver.rs`
  - `src/pr/restack/tests/pinned.rs`
  - `src/pr/restack/tests/onto_from.rs`
  - `src/pr/restack/tests/roots_served.rs`
  - `src/pr/restack/tests/git_unit.rs`
  - `src/pr/restack/tests/bare_roots.rs`
  - `src/pr/restack/tests/network_reads.rs`
  - `src/pr/restack/tests/network_errors.rs`
  - `src/pr/restack/tests/discovery.rs`
  - `src/pr/restack/tests/hostile_config.rs`
  - `src/pr/restack/tests/hostile_spellings.rs`
  - `src/pr/restack/tests/git_floor.rs`
  - `src/pr/restack/tests/identity.rs`
  - `src/pr/restack/tests/identity_layouts.rs`
  - `src/pr/restack/tests/identity_related.rs`
  - `src/pr/restack/tests/identity_roots.rs`
  - `src/pr/restack/tests/identity_sources.rs`
  - `src/pr/restack/tests/identity_trust.rs`
  - `src/pr/restack/tests/path_guard.rs`
  - `src/pr/restack/tests/alternates.rs`
  - `src/pr/restack/tests/dropped.rs`
  - `src/pr/restack/tests/hub.rs`
  - `src/pr/restack/tests/proof.rs`
  - `src/pr/threads/tests/defer.rs`
  - `src/pr/threads/tests/resolve.rs`
  - `src/pr/threads/tests/unread.rs`
  - `src/pr/threads/tests/write.rs`
  - `src/ready/body/tests/listing.rs`
  - `src/ready/body/tests/problems.rs`
  - `src/ready/body/tests/report.rs`
  - `src/setup/fields/tests/create.rs`
  - `src/setup/fields/tests/update.rs`
  - `src/setup/fields/tests/wanted.rs`
  - `src/setup/project_fields/tests/columns.rs`
  - `src/projects/tests/pages.rs`
  - `src/setup/projects/tests/fixes.rs`
  - `src/setup/tests/complete.rs`
  - `src/setup/tests/testing.rs`
  - `src/setup/views/tests/create.rs`
  - `src/setup/views/tests/fix.rs`
  - `src/setup/workflows/tests/support.rs`
  - `src/stack/tests/chain.rs`
  - `src/stack/tests/issue.rs`
- Integration tests sit in `crates/taskrock/tests/`. `cli.rs` runs the built binary with `--version`, with `--help`, with no argument and with `template`, and runs `release --note` against the fakes. Its three `#[ignore = "talks to GitHub"]` tests run `pr status` and `pr threads` with `--json` on the merged pull request 153. `ready.rs` runs `ready::run` against the fixtures through `FakeGh`. `check_config.rs` runs `taskrock check` on a config file, and with `--coverage` on a draft folder. `layout.rs` checks the unit-test layout of this section: each test file under `src` is named in docs/structure.md, each listed file exists, each module declared under `#[cfg(test)]` is a `tests.rs`, a `*_tests.rs` or a file in a `tests/` folder, and each file below a test-only module, and each `.rs` file under a `tests/` folder, reachable or not, is a `tests.rs`, a `*_tests.rs` or a file directly in a `tests/` folder, so a folder nested under `tests/` is refused. Each `tests.rs` file, each `*_tests.rs` file and each file directly in a `tests/` folder is declared by its parent module with `mod <name>;`, and that parent is in the module tree that `lib.rs` or `main.rs` reaches. No module written under `src`, inline or not, and wherever it sits (also in a function body, an `impl` block or a `const` block), has a `#[path]` attribute; a module that a macro generates is not scanned, and no `.rs` file under `src` opens with an inner `#![path]`. A `tests` or `*_tests` module, inline or not, keeps `#[cfg(test)]`, unless a test-only module declares it. A `cfg(…)` on a module, outer or inner, that mentions `test` is exactly `cfg(test)`, and a `cfg_attr` on a module or at the top of a file applies no `cfg` and no `#[path]` (other attributes, such as `doc(…)`, are fine). Its scanner of module declarations sits in `layout/scan.rs`. It reads each file with the `syn` crate, a dev-dependency: attributes, inline modules and raw identifiers (`r#name` is `name`) come from the parser, and `syn::visit` reaches every `mod` item of a file, and the body of a macro invocation or of `macro_rules!` is an opaque token stream, so the layout test does not scan modules generated by macros. Every check of module declarations (the layout of test-only modules and of their descendants, `#[cfg(test)]` on test modules, `#[path]`) reads every `.rs` file under `src`, reachable or not, and only the check that each test file is declared by its parent uses the module tree that `lib.rs` or `main.rs` reaches.
- Live tests are the files whose names start with `sandbox_`. They call GitHub. Each test has the attribute `#[ignore = "talks to GitHub"]`, so a normal test run skips it. The live tests of apply and claim write to `tailrocks/taskrock-sandbox`. The live test of setup, `sandbox_setup.rs`, runs `taskrock setup` twice on the sandbox project and expects no change the second time. The live test of `pr merge`, `sandbox_pr.rs`, opens a pull request on a new branch `sandbox/pr-<unix seconds>`, posts a PASS verdict for its head, opens a child pull request on that branch (`sandbox/child-<unix seconds>`), runs `taskrock pr merge` until it no longer exits 10, expects `pr status` to print `MERGED` and the child to be open with the base `main`, and closes the pull requests and deletes both branches.

The folder `crates/taskrock/fixtures/` holds the JSON answers of GitHub for the project tests, `project_fields.json` and `project_items.json`. It also holds five draft folders. `draft-good` is read by the draft and check tests. `draft-triage` has a Task and a Bug, for the tests of the statuses that `apply` sets. `draft-portfolio` has an Initiative and a `portfolio` key in its `plan.toml`, for the tests of the portfolio step. `draft-links` has one Task whose `parent` and `blocked_by` are links to issues that already exist and a `milestone` in its `plan.toml`, for the tests of those keys. `draft-bad` holds files that break the rules. No test reads it by name. The config fixtures are `config-good.toml`, a complete config that passes `check`, `config-bad.toml`, which breaks three rules, and `config-sandbox.toml`, the config that the live test of setup applies to the sandbox project. The folder `fixtures/pr/` holds answers of GitHub recorded with `gh api` from pull requests of tailrocks/velnor-new, for the tests of `pr::snapshot`: `pull-`, `checks-`, `status-`, `reviews-`, `comments-` and `threads-` files for the pull requests 2932, 2963, 3033 and 3084 (3084 was in the merge queue), and `rules-main.json`. Each file keeps the shape of the answer. It drops the fields that the snapshot does not read and cuts the long text of a body to its first or last characters, so that a verdict line survives. Each review body that has a verdict also has the first line `Reviewer: ...`. That line is synthetic: it is written into every verdict body of `reviews-*.json` for the rule that a verdict review needs one, and no recorded review had it.

## A draft

A draft is a folder. `plan.toml` holds `id`, `repo`, `project`, an optional `portfolio`, an optional `milestone` and one `[[milestones]]` table for each milestone. `milestone` is the title of an existing milestone that every created issue gets, unless the issue names its own `milestone`. `apply` looks it up by title in the repository of each issue and stops with `no milestone <title> in <owner>/<repo>. Run taskrock setup` before it creates anything when a repository lacks it. `portfolio` is the key of the portfolio project that gets the initiatives. Each other `.md` file is one issue. An issue file starts with TOML between two `+++` lines, and the Markdown body follows. The parser rejects any key that it does not know. This is a shortened issue from `fixtures/draft-good`:

```
+++
key = "T01"
title = "Add CSV rendering to the report command"
type = "Task"
parent = "E1"
milestone = "M1 Export"
agent = "tailrocks-systems-engineer"
+++
## Outcome
```

`parent` and `blocked_by` name a key of the draft, or an issue that already exists as a full link `https://github.com/<owner>/<repo>/issues/<number>`. `check` validates the shape of a link. `apply` reads the issue of a link with `GET repos/<owner>/<repo>/issues/<number>` for its `id` and then creates the new issue as its sub-issue, or blocks it by the issue, with the calls it uses for keys. This files a Bug under an epic that is already on GitHub in one step. Every issue except an Initiative needs a `parent`: `check` refuses an issue with none. A `parent` or `blocked_by` value that is a bare issue number, like `2878` or `#2878`, gets a message that names the link to write.

The issue keys are `key`, `title`, `type`, `repo`, `parent`, `blocked_by`, `milestone`, `agent`, `runtime`, `model`, `effort`, `review_agent`, `review_runtime`, `review_model` and `review_effort`. The type is `Initiative`, `Epic`, `Task`, `Bug` or `Feature`. The sections of the body come from the config. By default a task has `Outcome`, `Decisions already made`, `Steps`, `Done when` and `Out of scope`, and a bug has `What happens`, `Expected`, `How to reproduce` and `Environment`. [Setup](setup.md) lists the sections of each type. A checklist section needs at least one checkbox, and each box needs a command and its result.

## The checks and the generated CI

`mise run check` runs the format check, clippy, the tests, the doctests, the dependency checks, the policy check and the workflow check, as listed in [mise.toml](../mise.toml). The files in `.github/workflows/` are generated by `velnor-gen` from `.velnor/rust-ci.toml`, so a change goes into that file and never into a workflow. The workflow check fails when a generated file differs from the output of `velnor-gen`. The repository policy is `.alint.yml`. It extends a shared Rust policy at a pinned version, and it adds one rule that each `AGENTS.md` has a `CLAUDE.md` that points to it.
