//! The one place that starts Git processes for a restack.
//!
//! Every command runs the canonical `git` that the sealed environment checked, with exactly
//! that environment after `env_clear()`. Settings reach Git only as `GIT_CONFIG_*` pairs, never
//! as `-c` words. There are three places:
//! - a [`Query`] reads the operator's repository with the operator's config, `-C <cwd>`, from
//!   an empty directory. Queries never write and never start a configured program;
//! - [`Place::Private`] runs in a private repository under the temporary directory. It borrows
//!   the operator's objects through `objects/info/alternates`, has no hooks and no config of
//!   its own, reads no system or global config, and reads attributes from the empty tree only;
//! - [`Place::Network`] runs `fetch` and `push` on the private repository, from the empty
//!   directory, with only the forwarded operator settings of `network_config`.
//!
//! The private repository is removed when the `RealGit` is dropped.

use std::{
    ffi::OsString,
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::OnceLock,
};

use crate::scratch::{self, Scratch};

use super::{
    Git, Output, Place, Query,
    network_config::{self, Forwarded, Pair},
    program_path::{Context, canonical, inside_any},
    sealed::{self, Sealed, no_work_tree},
    untrusted::Roots,
};

type Cached<T> = OnceLock<Result<T, String>>;

/// The settings of every private command: no attributes file, no directory renames in the
/// rebase (they move a file the pull request added), and ASCII paths in `diff-tree`.
const PRIVATE: [(&str, &str); 3] = [
    ("core.attributesFile", "/dev/null"),
    ("merge.directoryRenames", "false"),
    ("core.quotePath", "true"),
];

/// Starts the real `git` with an explicit operator environment.
#[derive(Debug)]
pub struct RealGit {
    env: Vec<(OsString, OsString)>,
    /// The directory the restack runs in. Every spawn is refused when there is none.
    cwd: Option<PathBuf>,
    sealed: Cached<Sealed>,
    private: Cached<Private>,
    forwarded: Cached<Forwarded>,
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
        let cwd = std::env::current_dir().ok();
        Self::with_env(std::env::vars_os().collect(), cwd)
    }

    /// An explicit, complete operator environment and the directory it runs in.
    #[must_use]
    pub fn with_env(env: Vec<(OsString, OsString)>, cwd: Option<PathBuf>) -> Self {
        Self {
            env,
            cwd,
            sealed: OnceLock::new(),
            private: OnceLock::new(),
            forwarded: OnceLock::new(),
        }
    }

    /// The sealed environment, built and checked once before the first spawn: first against
    /// the roots on disk, then again against those and every root Git reports.
    fn sealed(&self) -> Result<&Sealed, String> {
        self.sealed
            .get_or_init(|| {
                let cwd = self.cwd.as_deref().ok_or_else(no_work_tree)?;
                let first = Sealed::new(&self.env, cwd)?;
                let roots = reported_roots(&first);
                first.widen(roots)
            })
            .as_ref()
            .map_err(Clone::clone)
    }

    /// `git` from the sealed environment, with only its variables, started in `cwd`.
    fn command(&self, cwd: &Path) -> Result<Command, String> {
        spawn(self.sealed()?, cwd)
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
        let common = self.query_text(Query::CommonDir)?;
        let format = self.query_text(Query::ObjectFormat)?;
        let sealed = self.sealed()?;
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

    fn query_text(&self, query: Query) -> Result<String, String> {
        let out = self.query(query)?;
        let text = out.text.trim();
        if !out.success || text.is_empty() || text.contains('\n') {
            return Err(format!("git {} failed", query.args().join(" ")));
        }
        Ok(text.to_owned())
    }

    /// The operator settings a network command and the rebase may use, read once.
    fn forwarded(&self) -> Result<&Forwarded, String> {
        self.forwarded
            .get_or_init(|| {
                let sealed = self.sealed()?;
                let private = self.private()?;
                let exec_path = self.exec_path()?;
                let mut roots = sealed.roots().to_vec();
                roots.push(canonical(private.dir.path()));
                let context = Context {
                    env: sealed.env(),
                    roots: &roots,
                    cwd: sealed.empty(),
                    exec_path: &exec_path,
                };
                let listing = self.query(Query::ConfigList)?;
                if !listing.success {
                    return Err("cannot read the operator config".to_owned());
                }
                let settings = network_config::parse_listing(listing.text.as_bytes());
                network_config::forward(&settings, &context, sealed.untrusted())
            })
            .as_ref()
            .map_err(Clone::clone)
    }

    /// Git's own helper directory, where a bare credential helper name is looked for.
    fn exec_path(&self) -> Result<Vec<PathBuf>, String> {
        let sealed = self.sealed()?;
        let mut command = self.command(sealed.empty())?;
        isolated(&mut command, []);
        command.arg("--exec-path");
        let out = finish(Ok(command))?;
        Ok(out
            .success
            .then(|| PathBuf::from(out.text.trim()))
            .into_iter()
            .collect())
    }
}

/// The sealed `git`, started in `cwd` with only the sealed variables.
fn spawn(sealed: &Sealed, cwd: &Path) -> Result<Command, String> {
    let mut command = sealed.launch(sealed.git())?;
    command
        .env_clear()
        .envs(sealed.vars())
        .current_dir(cwd)
        .stdin(Stdio::null());
    Ok(command)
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

/// The roots of `first`, and every one Git reports from the operator's directory: the top
/// level, the Git and common directories, and each work tree. A question Git cannot answer
/// adds nothing.
fn reported_roots(first: &Sealed) -> Roots {
    let ask = |args: &[&str]| {
        let command = spawn(first, first.empty()).map(|mut command| {
            command.arg("-C").arg(first.cwd()).args(args);
            command
        });
        finish(command)
            .ok()
            .filter(|out| out.success)
            .map(|out| out.text)
    };
    let mut roots = first.untrusted().clone();
    if let Some(top) = ask(&["rev-parse", "--show-toplevel"]) {
        roots.set_top(Path::new(top.trim_end_matches('\n')));
    }
    if let Some(dir) = ask(&["rev-parse", "--absolute-git-dir"]) {
        roots.add_git_dir(Path::new(dir.trim_end_matches('\n')));
    }
    if let Some(dir) = ask(&["rev-parse", "--path-format=absolute", "--git-common-dir"]) {
        roots.add_common(Path::new(dir.trim_end_matches('\n')));
    }
    if let Some(list) = ask(&["worktree", "list", "--porcelain", "-z"]) {
        for tree in list
            .split('\0')
            .filter_map(|line| line.strip_prefix("worktree "))
        {
            roots.add_tree(Path::new(tree));
        }
    }
    roots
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
        let sealed = self.sealed()?;
        let mut command = self.command(sealed.empty())?;
        command.arg("-C").arg(sealed.cwd()).args(query.args());
        finish(Ok(command))
    }

    fn run(&self, place: Place, args: &[&str]) -> Result<Output, String> {
        let forwarded = self.forwarded()?;
        let private = self.private()?;
        let command = match place {
            Place::Private => {
                let tree = Some(private.empty_tree.as_str());
                let mut command =
                    self.private_command(&private.repo(), tree, &forwarded.identity)?;
                command.args(args);
                command
            }
            Place::Network => {
                let mut command = self.command(self.sealed()?.empty())?;
                isolated(&mut command, &forwarded.network);
                let git_dir = private.repo().join(".git");
                command
                    .arg(format!("--git-dir={}", git_dir.display()))
                    .args(args);
                command
            }
        };
        finish(Ok(command))
    }
}
