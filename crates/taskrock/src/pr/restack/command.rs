//! The one place that starts Git processes for a restack.
//!
//! Every command runs the `git` that the sealed environment found, with exactly that
//! environment after `env_clear()`. There are three places:
//! - a [`Query`] reads the operator's repository with the operator's config, `-C <work tree>`,
//!   from an empty directory. Queries never write and never start a configured program;
//! - [`Place::Private`] runs in a private repository under the temporary directory. It borrows
//!   the operator's objects through `objects/info/alternates`, has no hooks and no config of
//!   its own, reads no system or global config, and reads attributes from the empty tree only;
//! - [`Place::Network`] runs `fetch` and `push` on the private repository, from the empty
//!   directory, with only the forwarded operator settings of `network_config`.
//!
//! The private repository is removed when the `RealGit` is dropped.

use std::{
    ffi::OsString,
    fs,
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::OnceLock,
};

use crate::scratch::Scratch;

use super::{
    Git, Output, Place, Query,
    network_config::{self, Forwarded},
    program_path::{Context, canonical, is_inside},
    sealed::{Sealed, no_work_tree, work_tree_of},
};

type Cached<T> = OnceLock<Result<T, String>>;

/// Starts the real `git` with an explicit operator environment.
#[derive(Debug)]
pub struct RealGit {
    env: Vec<(OsString, OsString)>,
    /// The work tree the process runs in: the nearest ancestor of its cwd that holds `.git`.
    /// Every spawn is refused when there is none.
    root: Option<PathBuf>,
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
        let root = std::env::current_dir()
            .ok()
            .and_then(|cwd| work_tree_of(&cwd));
        Self::with_env(std::env::vars_os().collect(), root)
    }

    /// An explicit, complete operator environment and the work tree it runs in.
    #[must_use]
    pub fn with_env(env: Vec<(OsString, OsString)>, root: Option<PathBuf>) -> Self {
        Self {
            env,
            root,
            sealed: OnceLock::new(),
            private: OnceLock::new(),
            forwarded: OnceLock::new(),
        }
    }

    /// The sealed environment, built and checked once before the first spawn.
    fn sealed(&self) -> Result<&Sealed, String> {
        self.sealed
            .get_or_init(|| {
                let root = self.root.as_deref().ok_or_else(no_work_tree)?;
                Sealed::new(&self.env, root)
            })
            .as_ref()
            .map_err(Clone::clone)
    }

    /// `git` from the sealed environment, with only its variables, started in `cwd`.
    fn command(&self, cwd: &Path) -> Result<Command, String> {
        let sealed = self.sealed()?;
        let mut command = Command::new(sealed.git());
        command
            .env_clear()
            .envs(sealed.vars())
            .current_dir(cwd)
            .stdin(Stdio::null());
        Ok(command)
    }

    /// A command in the private repository. `attributes` is the tree attributes are read from;
    /// it is `None` only while the repository is being made, before any file is checked out.
    fn private_command(&self, repo: &Path, attributes: Option<&str>) -> Result<Command, String> {
        let mut command = self.command(repo)?;
        command
            .env("GIT_CONFIG_NOSYSTEM", "1")
            .env("GIT_CONFIG_GLOBAL", "/dev/null")
            .args(["-c", "core.attributesFile=/dev/null"]);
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
        let dir = Scratch::new_in(&tmp_base(sealed), "restack-private")
            .map_err(|error| format!("cannot make the private repository: {error}"))?;
        if sealed
            .roots()
            .iter()
            .any(|root| is_inside(dir.path(), root))
        {
            return Err("the private repository would be inside the work tree".to_owned());
        }
        let repo = dir.path().join("repo");
        fs::create_dir(&repo).map_err(|error| format!("{}: {error}", repo.display()))?;
        let init = format!("--object-format={format}");
        let made = finish(self.private_command(&repo, None).map(|mut command| {
            command.args(["init", "-q", "--template=", &init, "."]);
            command
        }))?;
        if !made.success {
            return Err("cannot make the private repository".to_owned());
        }
        let info = repo.join(".git/objects/info");
        fs::create_dir_all(&info)
            .and_then(|()| fs::write(info.join("alternates"), format!("{common}/objects\n")))
            .map_err(|error| format!("cannot borrow the repository's objects: {error}"))?;
        let tree = finish(self.private_command(&repo, None).map(|mut command| {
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
                network_config::forward(&settings, &context)
            })
            .as_ref()
            .map_err(Clone::clone)
    }

    /// Git's own helper directory, where a bare credential helper name is looked for.
    fn exec_path(&self) -> Result<Vec<PathBuf>, String> {
        let sealed = self.sealed()?;
        let mut command = self.command(sealed.empty())?;
        command
            .env("GIT_CONFIG_NOSYSTEM", "1")
            .env("GIT_CONFIG_GLOBAL", "/dev/null")
            .arg("--exec-path");
        let out = finish(Ok(command))?;
        Ok(out
            .success
            .then(|| PathBuf::from(out.text.trim()))
            .into_iter()
            .collect())
    }
}

/// Where the private repository goes: the sealed `TMPDIR`, or the system temporary directory.
fn tmp_base(sealed: &Sealed) -> PathBuf {
    super::program_path::lookup(sealed.env(), "TMPDIR")
        .map_or_else(std::env::temp_dir, PathBuf::from)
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
        command.arg("-C").arg(sealed.root()).args(query.args());
        finish(Ok(command))
    }

    fn run(&self, place: Place, args: &[&str]) -> Result<Output, String> {
        match place {
            Place::Private => {
                let forwarded = self.forwarded()?;
                let private = self.private()?;
                let mut command =
                    self.private_command(&private.repo(), Some(&private.empty_tree))?;
                for setting in &forwarded.identity {
                    command.args(["-c", setting]);
                }
                command.args(args);
                finish(Ok(command))
            }
            Place::Network => {
                let forwarded = self.forwarded()?;
                let private = self.private()?;
                let sealed = self.sealed()?;
                let mut command = self.command(sealed.empty())?;
                command
                    .env("GIT_CONFIG_NOSYSTEM", "1")
                    .env("GIT_CONFIG_GLOBAL", "/dev/null");
                for setting in &forwarded.network {
                    command.args(["-c", setting]);
                }
                command
                    .arg(format!(
                        "--git-dir={}",
                        private.repo().join(".git").display()
                    ))
                    .args(args);
                finish(Ok(command))
            }
        }
    }
}
