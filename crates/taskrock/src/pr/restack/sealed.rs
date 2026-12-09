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
//! The roots are first read from disk; then the pinned `git` is asked for the rest with only
//! `PATH` and `HOME`, and everything is checked again before any call that carries a token.
//! One sealed environment serves the whole process (see [`Sealed::process`]), `gh` included.

use std::{
    ffi::{OsStr, OsString},
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::OnceLock,
};

use crate::scratch::Scratch;

use super::{
    launch::Launcher,
    program_path::{Context, Env, Program, check_file, find_in, inside_any, lookup, seal_path},
    untrusted::Roots,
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
const ALLOWED: [(&str, Kind); 26] = [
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
    /// The operator's directory: queries read the repository Git finds from it.
    cwd: PathBuf,
    path: Vec<PathBuf>,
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
    /// Returns the refusal text when no ancestor of `cwd` holds `.git`, when the roots cannot be
    /// read exactly from disk, or as `Sealed::with_roots`.
    pub fn new(env: &[(OsString, OsString)], cwd: &Path) -> Result<Self, String> {
        let roots = Roots::discover(cwd)?;
        if roots.is_empty() {
            return Err(no_work_tree());
        }
        Self::with_roots(env, cwd, roots)
    }

    /// Seal `env` against `roots`.
    ///
    /// # Errors
    ///
    /// Returns the refusal text when `PATH` is unset or holds an empty, relative, dangling or
    /// root entry, when it names no `git` outside the roots, when its `gh` lies in a root, or
    /// when a kept value fails the check of its kind.
    pub(super) fn with_roots(
        env: &[(OsString, OsString)],
        cwd: &Path,
        roots: Roots,
    ) -> Result<Self, String> {
        let all = roots.all();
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
        check_values(&sealed, &all, Some("TMPDIR"))?;
        let empty = empty_dir(&sealed, &all)?;
        let launcher = Launcher::new(&tmp_base(&sealed))?;
        check_values(&sealed, &all, None)?;
        let git = find_in("git", &path, &all)?;
        let gh = match find_in("gh", &path, &all) {
            Ok(gh) => Some(gh),
            Err(why) if why.ends_with("is not on PATH") => None,
            Err(why) => return Err(why),
        };
        Ok(Self {
            env: sealed,
            roots,
            all,
            cwd: cwd.to_path_buf(),
            path,
            git,
            gh,
            empty,
            launcher,
        })
    }

    /// This environment widened with every root the pinned `git` reports from the operator's
    /// directory. It asks with only `PATH` and `HOME`, before any call that carries a token.
    ///
    /// # Errors
    ///
    /// Returns the refusal text when a reported directory cannot be read exactly, or as
    /// [`Sealed::widen`].
    pub(super) fn reported(self) -> Result<Self, String> {
        let mut roots = self.roots.clone();
        roots.reported(|args| {
            let mut command = self.query_command().ok()?;
            command.args(args);
            let out = command.stderr(Stdio::null()).output().ok()?;
            out.status
                .success()
                .then(|| String::from_utf8_lossy(&out.stdout).into_owned())
        })?;
        self.widen(roots)
    }

    /// This environment, checked again against `roots`, which hold every root it was sealed
    /// for and more. Nothing is looked up again: `git` and `gh` stay the files first checked.
    ///
    /// # Errors
    ///
    /// Returns the refusal text when a `PATH` entry, `git`, `gh`, a directory of this run or a
    /// kept value lies in one of the new roots.
    pub(super) fn widen(mut self, roots: Roots) -> Result<Self, String> {
        let all = roots.all();
        if let Some(entry) = self.path.iter().find(|entry| inside_any(entry, &all)) {
            return Err(format!(
                "PATH entry {} is inside the work tree; restack refuses it",
                entry.display()
            ));
        }
        for program in std::iter::once(&self.git).chain(&self.gh) {
            if inside_any(&program.resolved, &all) {
                return Err(format!(
                    "{} resolves to {}, inside the work tree",
                    program.found.display(),
                    program.resolved.display()
                ));
            }
        }
        if inside_any(self.empty.path(), &all) || inside_any(self.launcher.dir(), &all) {
            return Err("the temporary directory is inside the work tree".to_owned());
        }
        check_values(&self.env, &all, None)?;
        self.roots = roots;
        self.all = all;
        Ok(self)
    }

    /// The environment of this process, sealed once for the directory it runs in and widened
    /// with every root Git reports. `gh` and `git` share it.
    ///
    /// # Errors
    ///
    /// Returns the refusal text when the directory cannot be read, or as [`Sealed::new`] and
    /// `Sealed::reported`.
    pub fn process() -> Result<&'static Self, String> {
        PROCESS
            .get_or_init(|| {
                let cwd = std::env::current_dir().map_err(|_| no_work_tree())?;
                Self::new(&std::env::vars_os().collect::<Vec<_>>(), &cwd)?.reported()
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

    /// The pinned `git` reading the operator's repository: `-C <cwd>` from the empty directory,
    /// with only `PATH` and `HOME`.
    pub(super) fn query_command(&self) -> Result<Command, String> {
        let mut command = self.launcher.command(&self.git)?;
        command
            .env_clear()
            .envs(
                self.vars()
                    .filter(|(name, _)| *name == "PATH" || *name == "HOME"),
            )
            .current_dir(self.empty())
            .stdin(Stdio::null())
            .arg("-C")
            .arg(&self.cwd);
        Ok(command)
    }

    pub(super) fn vars(&self) -> impl Iterator<Item = (&OsStr, &OsStr)> {
        self.env.iter().map(|(n, v)| (n.as_os_str(), v.as_os_str()))
    }
}

/// Check every kept value (or only `only`) against `roots`.
fn check_values(env: &Env, roots: &[PathBuf], only: Option<&str>) -> Result<(), String> {
    let context = Context { env, roots };
    env.iter()
        .filter(|(name, _)| only.is_none_or(|only| name == only))
        .try_for_each(|(name, value)| check_value(name, value, &context))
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

pub(super) fn no_work_tree() -> String {
    "the work tree is not found from the current directory; run restack inside it".to_owned()
}
