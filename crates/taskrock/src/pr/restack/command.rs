//! The one place that starts Git processes for a restack.
//!
//! Every command runs the canonical `git` that the sealed environment checked, after
//! `env_clear()`, and starts in the empty directory: no process starts among the pull request's
//! files. Settings reach Git only as `GIT_CONFIG_*` pairs, never as `-c` words. There are three
//! places:
//! - a [`Query`] reads the operator's repository with the operator's config, told where it is
//!   with `--git-dir` and `--work-tree`, and sees only what finds that config and the identity
//!   (`Sealed::query_command`). Queries never write and never start a configured program;
//! - [`Place::Private`] works on a private repository under the temporary directory. It borrows
//!   the operator's objects through `objects/info/alternates`, has no hooks and no config of
//!   its own, reads no system or global config, and reads attributes from the empty tree only.
//!   The operator's `user.name` and `user.email` are its only operator settings, so the commits
//!   it makes are not signed;
//! - [`Place::Network`] runs `fetch` and `push` on the private repository over HTTPS to one
//!   [`Remote`]: its token header scoped to its URL, no redirect, no prompt, no read of the
//!   operator's repository and no background maintenance. A failure keeps Git's standard error
//!   with the token removed.
//!
//! The private repository is removed when the `RealGit` is dropped.

use std::{
    ffi::OsString,
    path::{Path, PathBuf},
    process::Command,
    sync::OnceLock,
};

use crate::scratch::{self, Scratch};

use super::{
    Git, Output, Place, Query, Remote,
    identity::{self, Ident},
    program_path::inside_any,
    sealed::{self, Sealed},
    untrusted::no_work_tree,
};

type Cached<T> = OnceLock<Result<T, String>>;

/// A setting as `GIT_CONFIG_KEY_<n>` and `GIT_CONFIG_VALUE_<n>` take it.
type Pair = (String, String);

/// The settings of every private command: no attributes file, no directory renames in the
/// rebase (they move a file the pull request added), and ASCII paths in `diff-tree`.
const PRIVATE: [(&str, &str); 3] = [
    ("core.attributesFile", "/dev/null"),
    ("merge.directoryRenames", "false"),
    ("core.quotePath", "true"),
];

/// Starts the real `git` with the sealed environment of this process or an explicit one.
#[derive(Debug)]
pub struct RealGit {
    source: Source,
    private: Cached<Private>,
    identity: Cached<Vec<Pair>>,
}

/// Where the sealed environment comes from.
#[derive(Debug)]
enum Source {
    /// [`Sealed::process`], shared with `gh`.
    Process,
    /// An explicit operator environment and the directory it runs in, sealed on first use.
    /// Every spawn is refused when there is no directory.
    Explicit(Box<Explicit>),
}

#[derive(Debug)]
struct Explicit {
    env: Vec<(OsString, OsString)>,
    cwd: Option<PathBuf>,
    sealed: Cached<Sealed>,
}

/// The private repository: `<dir>/repo`, and the empty tree its attributes are read from.
#[derive(Debug)]
struct Private {
    dir: Scratch,
    empty_tree: String,
}

impl Private {
    fn repo(&self) -> PathBuf {
        self.dir.path().join("repo")
    }
}

impl RealGit {
    /// The environment of this process, as the CLI runs it.
    #[must_use]
    pub fn inherited() -> Self {
        Self::from_source(Source::Process)
    }

    /// An explicit, complete operator environment and the directory it runs in.
    #[must_use]
    pub fn with_env(env: Vec<(OsString, OsString)>, cwd: Option<PathBuf>) -> Self {
        Self::from_source(Source::Explicit(Box::new(Explicit {
            env,
            cwd,
            sealed: OnceLock::new(),
        })))
    }

    fn from_source(source: Source) -> Self {
        Self {
            source,
            private: OnceLock::new(),
            identity: OnceLock::new(),
        }
    }

    /// The sealed environment, built and checked once before the first spawn.
    fn sealed(&self) -> Result<&Sealed, String> {
        match &self.source {
            Source::Process => Sealed::process(),
            Source::Explicit(explicit) => explicit
                .sealed
                .get_or_init(|| {
                    let cwd = explicit.cwd.as_deref().ok_or_else(no_work_tree)?;
                    Sealed::new(&explicit.env, cwd)
                })
                .as_ref()
                .map_err(Clone::clone),
        }
    }

    /// `git` from the sealed environment, without `gh`'s variables, in the empty directory.
    fn command(&self) -> Result<Command, String> {
        let sealed = self.sealed()?;
        sealed.git(sealed.empty())
    }

    /// A command for the private repository with `settings` after the fixed ones. `attributes`
    /// is the tree attributes are read from; it is `None` only while the repository is being
    /// made, before any file is checked out.
    fn private_command(
        &self,
        attributes: Option<&str>,
        settings: &[Pair],
    ) -> Result<Command, String> {
        let mut command = self.command()?;
        let fixed = PRIVATE.map(|(key, value)| (key.to_owned(), value.to_owned()));
        isolated(&mut command, fixed.iter().chain(settings));
        if let Some(tree) = attributes {
            command.env("GIT_ATTR_SOURCE", tree);
        }
        Ok(command)
    }

    /// The private repository, made on first use.
    fn private(&self) -> Result<&Private, String> {
        self.private
            .get_or_init(|| self.make_private())
            .as_ref()
            .map_err(Clone::clone)
    }

    fn make_private(&self) -> Result<Private, String> {
        let format = self.query_text(Query::ObjectFormat)?;
        let sealed = self.sealed()?;
        let common = sealed.common().display();
        let dir = Scratch::new_in(&sealed::tmp_base(sealed.env()), "restack-private")
            .map_err(|error| format!("cannot make the private repository: {error}"))?;
        if inside_any(dir.path(), sealed.roots()) {
            return Err("the private repository would be inside the work tree".to_owned());
        }
        let repo = dir.path().join("repo");
        scratch::create_private_dir(&repo)
            .map_err(|error| format!("{}: {error}", repo.display()))?;
        let init = format!("--object-format={format}");
        let made = finish(self.private_command(None, &[]).map(|mut command| {
            command
                .args(["init", "-q", "--template=", &init])
                .arg(&repo);
            command
        }))?;
        if !made.success {
            return Err("cannot make the private repository".to_owned());
        }
        let info = repo.join(".git/objects/info");
        std::fs::create_dir_all(&info)
            .and_then(|()| std::fs::write(info.join("alternates"), format!("{common}/objects\n")))
            .map_err(|error| format!("cannot borrow the repository's objects: {error}"))?;
        let tree = finish(self.private_command(None, &[]).map(|mut command| {
            on(&mut command, &repo).arg("mktree");
            command
        }))?;
        let empty_tree = tree.text.trim().to_owned();
        if !tree.success || empty_tree.is_empty() {
            return Err("cannot write the empty tree".to_owned());
        }
        Ok(Private { dir, empty_tree })
    }

    /// The committer identity Git reports for the operator, as `user.name` and `user.email`,
    /// read once and checked against the operator's own configuration (`identity::check`).
    fn identity(&self) -> Result<&[Pair], String> {
        self.identity
            .get_or_init(|| {
                let asked = |query| {
                    self.query(query)
                        .map_err(|error| format!("cannot read the committer identity: {error}"))
                };
                let answer = asked(Query::Identity)?;
                let ident = answer
                    .success
                    .then(|| Ident::parse(&answer.text))
                    .flatten()
                    .ok_or("cannot read the committer identity: git var GIT_COMMITTER_IDENT gave no identity")?;
                let (found, config) = self.query_bytes(Query::IdentityConfig)?;
                if !found {
                    return Err("cannot read the committer identity: git config failed".to_owned());
                }
                let sealed = self.sealed()?;
                identity::check(&config, |file| sealed.may_set_identity(file))?;
                Ok(ident.settings().to_vec())
            })
            .as_deref()
            .map_err(Clone::clone)
    }

    /// What `query` printed, as bytes, and whether it answered (see [`Query::none_is_an_answer`]).
    fn query_bytes(&self, query: Query) -> Result<(bool, Vec<u8>), String> {
        let mut command = self.sealed()?.query_command()?;
        command.args(query.args());
        let result = command.output().map_err(|error| error.to_string())?;
        let none = query.none_is_an_answer()
            && result.status.code() == Some(1)
            && result.stdout.is_empty();
        Ok((result.status.success() || none, result.stdout))
    }

    fn query_text(&self, query: Query) -> Result<String, String> {
        let out = self.query(query)?;
        let text = out.text.trim();
        if !out.success || text.is_empty() || text.contains('\n') {
            return Err(format!("git {} failed", query.args().join(" ")));
        }
        Ok(text.to_owned())
    }
}

/// Tell `command` which repository and work tree it works on, since it does not start there.
fn on<'a>(command: &'a mut Command, repo: &Path) -> &'a mut Command {
    command
        .arg(format!("--git-dir={}", repo.join(".git").display()))
        .arg(format!("--work-tree={}", repo.display()))
}

/// No system or global config, and exactly `settings` as `GIT_CONFIG_*` pairs.
fn isolated<'a>(command: &mut Command, settings: impl IntoIterator<Item = &'a Pair>) {
    command
        .env("GIT_CONFIG_NOSYSTEM", "1")
        .env("GIT_CONFIG_GLOBAL", "/dev/null");
    let mut count = 0_usize;
    for (key, value) in settings {
        command
            .env(format!("GIT_CONFIG_KEY_{count}"), key)
            .env(format!("GIT_CONFIG_VALUE_{count}"), value);
        count += 1;
    }
    command.env("GIT_CONFIG_COUNT", count.to_string());
}

fn finish(command: Result<Command, String>) -> Result<Output, String> {
    let result = command?.output().map_err(|error| error.to_string())?;
    Ok(Output {
        success: result.status.success(),
        text: String::from_utf8_lossy(&result.stdout).into_owned(),
    })
}

impl Git for RealGit {
    fn query(&self, query: Query) -> Result<Output, String> {
        let (success, bytes) = self.query_bytes(query)?;
        let text = String::from_utf8(bytes).map_err(|_| {
            format!(
                "git {} printed text that is not UTF-8",
                query.args().join(" ")
            )
        })?;
        Ok(Output { success, text })
    }

    fn run(&self, place: Place<'_>, args: &[&str]) -> Result<Output, String> {
        let identity = self.identity()?;
        let private = self.private()?;
        let command = match place {
            Place::Private => {
                let tree = Some(private.empty_tree.as_str());
                let mut command = self.private_command(tree, identity)?;
                on(&mut command, &private.repo()).args(args);
                command
            }
            Place::Network(remote) => {
                let mut command = self.command()?;
                isolated(&mut command, &remote.settings());
                command.env("GIT_TERMINAL_PROMPT", "0");
                on(&mut command, &private.repo()).args(args);
                return network(command, remote, args);
            }
        };
        finish(Ok(command))
    }
}

/// Run a network command. A failure keeps Git's standard error, with every form of the token
/// replaced, after `<command> failed`.
fn network(mut command: Command, remote: &Remote, args: &[&str]) -> Result<Output, String> {
    let result = command.output().map_err(|error| error.to_string())?;
    if result.status.success() {
        return Ok(Output {
            success: true,
            text: String::from_utf8_lossy(&result.stdout).into_owned(),
        });
    }
    let stderr = remote.redact(String::from_utf8_lossy(&result.stderr).trim());
    let verb = args.first().copied().unwrap_or("git");
    Err(format!("{verb} failed: {stderr}"))
}
