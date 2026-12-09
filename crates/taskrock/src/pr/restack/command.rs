//! The one place that starts Git processes for a restack.
//!
//! Every command runs the canonical `git` that the sealed environment checked, after
//! `env_clear()`. Settings reach Git only as `GIT_CONFIG_*` pairs, never as `-c` words. There
//! are three places:
//! - a [`Query`] reads the operator's repository with the operator's config, `-C <cwd>`, from
//!   an empty directory, with only `PATH` and `HOME`. Queries never write and never start a
//!   configured program;
//! - [`Place::Private`] runs in a private repository under the temporary directory. It borrows
//!   the operator's objects through `objects/info/alternates`, has no hooks and no config of
//!   its own, reads no system or global config, and reads attributes from the empty tree only.
//!   The operator's `user.name` and `user.email` are its only operator settings;
//! - [`Place::Network`] runs `fetch` and `push` on the private repository, from the empty
//!   directory, over HTTPS to one [`Remote`]: its token header scoped to its URL, no redirect,
//!   no prompt, no read of the operator's repository and no background maintenance. A
//!   failure keeps Git's standard error with the token removed.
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

    /// `git` from the sealed environment, without `gh`'s variables, started in `cwd`.
    fn command(&self, cwd: &Path) -> Result<Command, String> {
        self.sealed()?.git(cwd)
    }

    /// A command in the private repository with `settings` after the fixed ones. `attributes`
    /// is the tree attributes are read from; it is `None` only while the repository is being
    /// made, before any file is checked out.
    fn private_command(
        &self,
        repo: &Path,
        attributes: Option<&str>,
        settings: &[Pair],
    ) -> Result<Command, String> {
        let mut command = self.command(repo)?;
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
        let made = finish(self.private_command(&repo, None, &[]).map(|mut command| {
            command.args(["init", "-q", "--template=", &init, "."]);
            command
        }))?;
        if !made.success {
            return Err("cannot make the private repository".to_owned());
        }
        let info = repo.join(".git/objects/info");
        std::fs::create_dir_all(&info)
            .and_then(|()| std::fs::write(info.join("alternates"), format!("{common}/objects\n")))
            .map_err(|error| format!("cannot borrow the repository's objects: {error}"))?;
        let tree = finish(self.private_command(&repo, None, &[]).map(|mut command| {
            command.arg("mktree");
            command
        }))?;
        let empty_tree = tree.text.trim().to_owned();
        if !tree.success || empty_tree.is_empty() {
            return Err("cannot write the empty tree".to_owned());
        }
        Ok(Private { dir, empty_tree })
    }

    /// The committer identity Git reports for the operator, as `user.name` and `user.email`,
    /// read once. It is refused when a file a pull request can write sets either.
    fn identity(&self) -> Result<&[Pair], String> {
        self.identity
            .get_or_init(|| {
                let refuse = |why: &str| format!("cannot read the committer identity: {why}");
                let answer = self.query(Query::Identity)?;
                let pairs = answer
                    .success
                    .then(|| parse_ident(&answer.text))
                    .flatten()
                    .ok_or_else(|| refuse("git var GIT_COMMITTER_IDENT gave no identity"))?;
                let origins = self.query(Query::IdentityOrigins)?;
                let sealed = self.sealed()?;
                for file in origin_files(&origins.text) {
                    if !sealed.may_set_identity(Path::new(file)) {
                        return Err(format!(
                            "{file} sets the committer identity from inside the work tree; \
                             restack refuses it"
                        ));
                    }
                }
                Ok(pairs.to_vec())
            })
            .as_deref()
            .map_err(Clone::clone)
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

/// `user.name` and `user.email` from `Name <email> <time> <zone>`, as Git prints an identity.
fn parse_ident(text: &str) -> Option<[Pair; 2]> {
    let line = text.strip_suffix('\n').unwrap_or(text);
    let (head, _zone) = line.rsplit_once(' ')?;
    let (head, _time) = head.rsplit_once(' ')?;
    let (name, rest) = head.rsplit_once('<')?;
    let email = rest.strip_suffix('>')?;
    let name = name.strip_suffix(' ').unwrap_or(name);
    (!name.is_empty() && !email.is_empty() && !line.contains('\n')).then(|| {
        [
            ("user.name".to_owned(), name.to_owned()),
            ("user.email".to_owned(), email.to_owned()),
        ]
    })
}

/// The files named by `config --show-origin -z`: each record is `<origin>\0<key>\n<value>\0`.
fn origin_files(text: &str) -> impl Iterator<Item = &str> {
    text.split('\0')
        .step_by(2)
        .filter_map(|origin| origin.strip_prefix("file:"))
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
        let mut command = self.sealed()?.query_command()?;
        command.args(query.args());
        finish(Ok(command))
    }

    fn run(&self, place: Place<'_>, args: &[&str]) -> Result<Output, String> {
        let identity = self.identity()?;
        let private = self.private()?;
        let command = match place {
            Place::Private => {
                let tree = Some(private.empty_tree.as_str());
                let mut command = self.private_command(&private.repo(), tree, identity)?;
                command.args(args);
                command
            }
            Place::Network(remote) => {
                let mut command = self.command(self.sealed()?.empty())?;
                isolated(&mut command, &remote.settings());
                command.env("GIT_TERMINAL_PROMPT", "0");
                let git_dir = private.repo().join(".git");
                command
                    .arg(format!("--git-dir={}", git_dir.display()))
                    .args(args);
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
