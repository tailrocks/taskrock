//! The one process environment of a restack, built before anything is spawned.
//!
//! `gh` and every Git command run with exactly this map after `env_clear()`. It is an
//! allowlist: a variable that is not named below never reaches a child, whatever it does
//! (`BASH_ENV`, `LD_PRELOAD`, `PYTHONPATH`, `GIT_COMMON_DIR`, …). Each kept value is checked
//! for its kind, and a path is refused when it lies in a root. No variable names a program:
//! Git talks HTTPS with a token restack supplies, so nothing like `GIT_SSH` or `GIT_ASKPASS` is
//! kept. `PATH` is read once, every entry canonical, existing and outside every root, and each
//! name keeps its last value, as `Command::envs` would. Children run from an empty directory
//! outside every root, and `git` and `gh` are started by the canonical paths they were
//! checked at.
//!
//! The roots are found from the file system alone (see [`super::untrusted`]) and every check runs
//! against them before the first spawn. The pinned `git` is then told where the repository is
//! (`--git-dir`, `--work-tree`) and reads only what is needed to identify the committer.
//! One sealed environment serves the whole process (see [`Sealed::process`]), `gh` included.

use std::{
    ffi::{OsStr, OsString},
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::OnceLock,
};

use crate::scratch::Scratch;

use super::{
    landing,
    launch::Launcher,
    layout,
    program_path::{Context, Env, Program, check_file, find_in, inside_any, lookup, seal_path},
    untrusted::{Repo, Roots, no_work_tree},
};

/// What a kept value must satisfy, beyond not naming the work tree.
#[derive(Debug, Clone, Copy)]
enum Kind {
    Plain,
    /// An absolute path outside every root.
    Dir,
    /// A proxy URL with an allowed scheme.
    Proxy,
    /// A locale name, or a path to locale data outside every root.
    Locale,
}

/// The schemes libcurl takes for a proxy.
const PROXY_SCHEMES: [&str; 6] = ["http", "https", "socks4", "socks4a", "socks5", "socks5h"];

/// Variables only `gh` sees: no Git child gets a token or `gh`'s config.
const GH_ONLY: [&str; 5] = [
    "GH_TOKEN",
    "GITHUB_TOKEN",
    "GH_HOST",
    "GH_CONFIG_DIR",
    "XDG_CONFIG_HOME",
];

/// The variables a child may see. `LC_*` names are `Locale` too.
const ALLOWED: [(&str, Kind); 27] = [
    ("PATH", Kind::Plain),
    ("HOME", Kind::Dir),
    ("USER", Kind::Plain),
    ("LOGNAME", Kind::Plain),
    ("LANG", Kind::Locale),
    ("TERM", Kind::Plain),
    ("TMPDIR", Kind::Dir),
    ("GH_TOKEN", Kind::Plain),
    ("GITHUB_TOKEN", Kind::Plain),
    ("GH_HOST", Kind::Plain),
    ("GH_CONFIG_DIR", Kind::Dir),
    ("XDG_CONFIG_HOME", Kind::Dir),
    ("GIT_CONFIG_GLOBAL", Kind::Dir),
    ("GIT_TERMINAL_PROMPT", Kind::Plain),
    ("GIT_AUTHOR_NAME", Kind::Plain),
    ("GIT_AUTHOR_EMAIL", Kind::Plain),
    ("GIT_COMMITTER_NAME", Kind::Plain),
    ("GIT_COMMITTER_EMAIL", Kind::Plain),
    ("EMAIL", Kind::Plain),
    ("GIT_SSL_CAINFO", Kind::Dir),
    ("SSL_CERT_FILE", Kind::Dir),
    ("https_proxy", Kind::Proxy),
    ("HTTPS_PROXY", Kind::Proxy),
    ("ALL_PROXY", Kind::Proxy),
    ("all_proxy", Kind::Proxy),
    ("NO_PROXY", Kind::Plain),
    ("no_proxy", Kind::Plain),
];

fn kind(name: &OsStr) -> Option<Kind> {
    let name = name.to_str()?;
    ALLOWED
        .iter()
        .find(|(allowed, _)| *allowed == name)
        .map(|(_, kind)| *kind)
        .or_else(|| (name.starts_with("LC_")).then_some(Kind::Locale))
}

/// The sealed environment of this process: see [`Sealed::process`].
static PROCESS: OnceLock<Result<Sealed, String>> = OnceLock::new();

/// The sealed environment, the untrusted roots, the pinned `git` and `gh`, and an empty
/// directory to run in.
#[derive(Debug)]
pub struct Sealed {
    env: Vec<(OsString, OsString)>,
    roots: Roots,
    /// Every root of `roots`, work trees first.
    all: Vec<PathBuf>,
    /// The repository found from the operator's directory.
    repo: Repo,
    git: Program,
    /// `None` when `PATH` names no `gh`: only a call to it fails then.
    gh: Option<Program>,
    empty: Scratch,
    launcher: Launcher,
}

impl Sealed {
    /// Seal `env` for a restack started in `cwd`, with the roots found from it on disk.
    ///
    /// # Errors
    ///
    /// Returns the refusal text when no ancestor of `cwd` holds `.git`, when what it leads to
    /// cannot be followed exactly, when the repository is shallow or borrows objects from a
    /// work tree, when `PATH` is unset or holds an empty, relative, dangling or root entry, when
    /// it names no `git` outside the roots, when its `gh` lies in a root, or when a kept value
    /// fails the check of its kind.
    pub fn new(env: &[(OsString, OsString)], cwd: &Path) -> Result<Self, String> {
        let (repo, roots) = Roots::discover(cwd)?;
        landing::check(&repo.common, roots.trees())?;
        Self::with_roots(env, repo, roots)
    }

    fn with_roots(env: &[(OsString, OsString)], repo: Repo, roots: Roots) -> Result<Self, String> {
        let all = roots.all();
        let own = roots.own();
        let mut sealed: Vec<(OsString, OsString)> = Vec::new();
        for (name, value) in env.iter().filter(|(name, _)| kind(name).is_some()) {
            match sealed.iter_mut().find(|(have, _)| have == name) {
                Some(entry) => entry.1.clone_from(value),
                None => sealed.push((name.clone(), value.clone())),
            }
        }
        let raw = lookup(&sealed, "PATH").ok_or("PATH is unset")?;
        let path = seal_path(raw, &all)?;
        let joined = std::env::join_paths(&path).map_err(|error| format!("PATH: {error}"))?;
        for (name, value) in &mut sealed {
            if name == "PATH" {
                value.clone_from(&joined);
            }
        }
        check_values(&sealed, &all, &own, Some("TMPDIR"))?;
        let empty = empty_dir(&sealed, &all)?;
        let launcher = Launcher::new(&tmp_base(&sealed))?;
        let git = find_in("git", &path, &all)?;
        let gh = match find_in("gh", &path, &all) {
            Ok(gh) => Some(gh),
            Err(why) if why.ends_with("is not on PATH") => None,
            Err(why) => return Err(why),
        };
        let mut sealed = Self {
            env: sealed,
            roots,
            all,
            repo,
            git,
            gh,
            empty,
            launcher,
        };
        sealed.vet_layout()?;
        check_values(&sealed.env, &sealed.all, &sealed.roots.own(), None)?;
        Ok(sealed)
    }

    /// Ask the pinned `git` what the file system does not say (see [`layout`]): refuse a layout
    /// whose main work tree is unknown, and keep as unrelated only the repositories around the
    /// operator's directory that are proven so.
    fn vet_layout(&mut self) -> Result<(), String> {
        layout::check_main_tree(self, &self.repo)?;
        let proven = layout::unrelated(self, &self.repo, &self.roots.own());
        self.roots.keep_unrelated(&proven);
        Ok(())
    }

    /// The pinned `git` on the repository at `git_dir`, in the empty directory, with `PATH` only
    /// and no system or global config: for what is asked before the operator's values are
    /// checked. Returns the exit code and what it printed.
    pub(super) fn probe(
        &self,
        git_dir: &Path,
        args: &[&str],
    ) -> Result<(Option<i32>, Vec<u8>), String> {
        let path = lookup(&self.env, "PATH").ok_or("PATH is unset")?;
        let mut command = self.launcher.command(&self.git)?;
        command
            .env_clear()
            .env("PATH", path)
            .env("GIT_CONFIG_NOSYSTEM", "1")
            .env("GIT_CONFIG_GLOBAL", "/dev/null")
            .current_dir(self.empty())
            .stdin(Stdio::null())
            .arg(format!("--git-dir={}", git_dir.display()))
            .args(args);
        let out = command.output().map_err(|error| error.to_string())?;
        Ok((out.status.code(), out.stdout))
    }

    /// The repositories around the operator's directory that restack could follow and has not
    /// yet proven unrelated.
    pub(super) fn around_repos(&self) -> Vec<Repo> {
        self.roots.around_repos()
    }

    /// The environment of this process, sealed once for the directory it runs in. `gh` and
    /// `git` share it.
    ///
    /// # Errors
    ///
    /// Returns the refusal text when the directory cannot be read, or as [`Sealed::new`].
    pub fn process() -> Result<&'static Self, String> {
        PROCESS
            .get_or_init(|| {
                let cwd = std::env::current_dir().map_err(|_| no_work_tree())?;
                Self::new(&std::env::vars_os().collect::<Vec<_>>(), &cwd)
            })
            .as_ref()
            .map_err(Clone::clone)
    }

    /// Remove the temporary directories of [`Sealed::process`]. A value in a `static` is never
    /// dropped, so the command calls this once it is done; running it twice, or before the
    /// environment was sealed, does nothing.
    pub fn clean_up_process() {
        if let Some(Ok(sealed)) = PROCESS.get() {
            for dir in [sealed.empty.path(), sealed.launcher.dir()] {
                std::fs::remove_dir_all(dir).ok();
            }
        }
    }

    pub(super) fn env(&self) -> &Env {
        &self.env
    }

    /// Every root, work trees first.
    pub(super) fn roots(&self) -> &[PathBuf] {
        &self.all
    }

    /// An empty directory outside every root, for a child's cwd.
    #[must_use]
    pub fn empty(&self) -> &Path {
        self.empty.path()
    }

    /// The pinned `gh`, with every sealed variable, in the empty directory.
    ///
    /// # Errors
    ///
    /// Returns the refusal text when `PATH` names no `gh`.
    pub fn gh(&self) -> Result<Command, String> {
        let gh = self.gh.as_ref().ok_or("gh is not on PATH")?;
        let mut command = self.launcher.command(gh)?;
        command
            .env_clear()
            .envs(self.vars())
            .current_dir(self.empty())
            .stdin(Stdio::null());
        Ok(command)
    }

    /// The pinned `git` in `cwd`, with the sealed variables but none of `gh`'s.
    pub(super) fn git(&self, cwd: &Path) -> Result<Command, String> {
        let mut command = self.launcher.command(&self.git)?;
        command
            .env_clear()
            .envs(
                self.vars()
                    .filter(|(name, _)| !GH_ONLY.iter().any(|gh| name == gh)),
            )
            .current_dir(cwd)
            .stdin(Stdio::null());
        Ok(command)
    }

    /// The common directory the private repository borrows objects from.
    pub(super) fn common(&self) -> &Path {
        &self.repo.common
    }

    /// Whether the config file `file` may set the committer identity.
    pub(super) fn may_set_identity(&self, file: &Path) -> bool {
        self.roots.may_set_identity(file)
    }

    /// The pinned `git` reading the operator's repository, from the empty directory: it is told
    /// the Git directory and the work tree, and sees only what finds the operator's config and
    /// identity (`PATH`, `HOME`, `XDG_CONFIG_HOME`, `GIT_CONFIG_GLOBAL` and the identity
    /// variables).
    pub(super) fn query_command(&self) -> Result<Command, String> {
        const SEEN: [&str; 7] = [
            "PATH",
            "HOME",
            "XDG_CONFIG_HOME",
            "GIT_CONFIG_GLOBAL",
            "GIT_COMMITTER_NAME",
            "GIT_COMMITTER_EMAIL",
            "EMAIL",
        ];
        let mut command = self.launcher.command(&self.git)?;
        command
            .env_clear()
            .envs(
                self.vars()
                    .filter(|(name, _)| SEEN.iter().any(|seen| name == seen)),
            )
            .current_dir(self.empty())
            .stdin(Stdio::null())
            .arg(format!("--git-dir={}", self.repo.git_dir.display()))
            .arg(format!("--work-tree={}", self.repo.tree.display()));
        Ok(command)
    }

    pub(super) fn vars(&self) -> impl Iterator<Item = (&OsStr, &OsStr)> {
        self.env.iter().map(|(n, v)| (n.as_os_str(), v.as_os_str()))
    }
}

/// Check every kept value (or only `only`) against `all`; the operator's own configuration
/// (`HOME`, `XDG_CONFIG_HOME`, `GIT_CONFIG_GLOBAL`) only against `own`, so a dotfiles repository
/// around the home directory is no reason to refuse.
fn check_values(
    env: &Env,
    all: &[PathBuf],
    own: &[PathBuf],
    only: Option<&str>,
) -> Result<(), String> {
    env.iter()
        .filter(|(name, _)| only.is_none_or(|only| name == only))
        .try_for_each(|(name, value)| {
            let personal = ["HOME", "XDG_CONFIG_HOME", "GIT_CONFIG_GLOBAL"]
                .iter()
                .any(|personal| name == personal);
            let context = Context {
                env,
                roots: if personal { own } else { all },
            };
            check_value(name, value, &context)
        })
}

/// The sealed `TMPDIR`, or the system temporary directory.
pub(super) fn tmp_base(env: &Env) -> PathBuf {
    lookup(env, "TMPDIR").map_or_else(std::env::temp_dir, PathBuf::from)
}

fn check_value(name: &OsStr, value: &OsStr, context: &Context<'_>) -> Result<(), String> {
    let Some(kind) = kind(name) else {
        return Ok(());
    };
    let name = name.to_string_lossy();
    let text = value.to_string_lossy();
    let refuse = |why: String| format!("{name} is refused: {why}");
    match kind {
        Kind::Plain => Ok(()),
        Kind::Locale if !text.contains('/') => Ok(()),
        Kind::Dir | Kind::Locale => check_file(&text, context),
        Kind::Proxy if is_proxy_url(&text) => Ok(()),
        Kind::Proxy => Err("the value is not a proxy URL with an allowed scheme".to_owned()),
    }
    .map_err(refuse)
}

/// `scheme://rest` with an allowed scheme, a non-empty rest and no space or control character.
fn is_proxy_url(text: &str) -> bool {
    text.split_once("://").is_some_and(|(scheme, rest)| {
        PROXY_SCHEMES
            .iter()
            .any(|allowed| scheme.eq_ignore_ascii_case(allowed))
            && !rest.is_empty()
            && !rest.chars().any(|c| c.is_whitespace() || c.is_control())
    })
}

/// A fresh empty directory under the sealed `TMPDIR` (or the system one), outside every root.
fn empty_dir(env: &Env, roots: &[PathBuf]) -> Result<Scratch, String> {
    let base = tmp_base(env);
    let empty = Scratch::new_in(&base, "restack-empty").map_err(|error| {
        format!(
            "cannot make an empty directory in {}: {error}",
            base.display()
        )
    })?;
    if inside_any(empty.path(), roots) {
        return Err(format!(
            "the temporary directory {} is inside the work tree",
            base.display()
        ));
    }
    Ok(empty)
}
