//! The one process environment of a restack, built before anything is spawned.
//!
//! `gh` and every Git command run with exactly this map after `env_clear()`. It is an
//! allowlist: a variable that is not named below never reaches a child, whatever it does
//! (`BASH_ENV`, `LD_PRELOAD`, `PYTHONPATH`, `GIT_COMMON_DIR`, …). Each kept value is checked
//! for its kind and refused when it names the work tree. `PATH` is read once, every entry
//! canonical, existing and outside the work tree, and each name keeps its last value, as
//! `Command::envs` would. Children run from an empty directory outside the work tree, and a
//! program is started by the canonical path it was checked at.

use std::{
    ffi::{OsStr, OsString},
    fs,
    path::{Path, PathBuf},
    process::Command,
};

use crate::scratch::Scratch;

use super::{
    launch::{Launcher, pin_ssh},
    program_path::{
        Context, Env, Program, check_command, check_file, check_program, find_in, inside_any,
        lookup,
    },
    untrusted::Roots,
};

/// What a kept value must satisfy, beyond not naming the work tree.
#[derive(Debug, Clone, Copy)]
enum Kind {
    Plain,
    /// An absolute path outside the work tree.
    Dir,
    /// One program path, never split.
    Program,
    /// A command line the shell runs.
    Command,
    /// A locale name, or a path to locale data outside the work tree.
    Locale,
}

/// The variables a child may see. `LC_*` names are `Locale` too.
const ALLOWED: [(&str, Kind); 32] = [
    ("PATH", Kind::Plain),
    ("HOME", Kind::Dir),
    ("USER", Kind::Plain),
    ("LOGNAME", Kind::Plain),
    ("LANG", Kind::Locale),
    ("TERM", Kind::Plain),
    ("TMPDIR", Kind::Dir),
    ("SSH_AUTH_SOCK", Kind::Dir),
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
    ("GIT_SSH", Kind::Program),
    ("GIT_ASKPASS", Kind::Program),
    ("SSH_ASKPASS", Kind::Program),
    ("GIT_SSH_COMMAND", Kind::Command),
    ("http_proxy", Kind::Plain),
    ("https_proxy", Kind::Plain),
    ("HTTP_PROXY", Kind::Plain),
    ("HTTPS_PROXY", Kind::Plain),
    ("ALL_PROXY", Kind::Plain),
    ("all_proxy", Kind::Plain),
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

/// The sealed environment, the untrusted roots, the resolved `git` and an empty directory to
/// run in.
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
    empty: Scratch,
    launcher: Launcher,
}

impl Sealed {
    /// Seal `env` for a restack started in `cwd`, with the roots found from it on disk.
    ///
    /// # Errors
    ///
    /// Returns the refusal text when no ancestor of `cwd` holds `.git`, or as
    /// [`Sealed::with_roots`].
    pub fn new(env: &[(OsString, OsString)], cwd: &Path) -> Result<Self, String> {
        let roots = Roots::discover(cwd);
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
    /// root entry, when it names no `git` outside the roots, when the `ssh` it names lies in a
    /// root, or when a kept value names a root or fails the check of its kind.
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
        check_values(&sealed, &all, Path::new("/"), Some("TMPDIR"))?;
        let empty = empty_dir(&sealed, &all)?;
        let launcher = Launcher::new(&tmp_base(&sealed))?;
        pin_ssh(&mut sealed, &path, &all, &launcher)?;
        check_values(&sealed, &all, empty.path(), None)?;
        let git = find_in("git", &path, &all)?;
        Ok(Self {
            env: sealed,
            roots,
            all,
            cwd: cwd.to_path_buf(),
            path,
            git,
            empty,
            launcher,
        })
    }

    /// This environment, checked again against `roots`, which hold every root it was sealed
    /// for and more. Nothing is looked up again: `git` and `ssh` stay the files first checked.
    ///
    /// # Errors
    ///
    /// Returns the refusal text when a `PATH` entry, `git`, a directory of this run or a kept
    /// value lies in one of the new roots.
    pub(super) fn widen(mut self, roots: Roots) -> Result<Self, String> {
        let all = roots.all();
        if let Some(entry) = self.path.iter().find(|entry| inside_any(entry, &all)) {
            return Err(format!(
                "PATH entry {} is inside the work tree; restack refuses it",
                entry.display()
            ));
        }
        if inside_any(&self.git.resolved, &all) {
            return Err(format!(
                "git resolves to {}, inside the work tree",
                self.git.resolved.display()
            ));
        }
        if inside_any(self.empty.path(), &all) || inside_any(self.launcher.dir(), &all) {
            return Err("the temporary directory is inside the work tree".to_owned());
        }
        check_values(&self.env, &all, self.empty.path(), None)?;
        self.roots = roots;
        self.all = all;
        Ok(self)
    }

    /// Seal the environment of this process for the directory it runs in.
    ///
    /// # Errors
    ///
    /// Returns the refusal text when the directory cannot be read, or as [`Sealed::new`].
    pub fn inherited() -> Result<Self, String> {
        let cwd = std::env::current_dir().map_err(|_| no_work_tree())?;
        Self::new(&std::env::vars_os().collect::<Vec<_>>(), &cwd)
    }

    pub(super) fn env(&self) -> &Env {
        &self.env
    }

    /// The directory the restack was started in.
    pub(super) fn cwd(&self) -> &Path {
        &self.cwd
    }

    pub(super) fn untrusted(&self) -> &Roots {
        &self.roots
    }

    /// Every root, work trees first.
    pub(super) fn roots(&self) -> &[PathBuf] {
        &self.all
    }

    pub(super) fn git(&self) -> &Program {
        &self.git
    }

    /// An empty directory outside every root, for a child's cwd.
    #[must_use]
    pub fn empty(&self) -> &Path {
        self.empty.path()
    }

    /// A command that starts `program` by the file it was checked at.
    pub(super) fn launch(&self, program: &Program) -> Result<Command, String> {
        self.launcher.command(program)
    }

    /// A command that starts `name` from the sealed `PATH`, by the canonical file that was
    /// checked to lie outside every root, with only the sealed variables, in the empty
    /// directory.
    ///
    /// # Errors
    ///
    /// Returns the refusal text when `name` is not found or lies inside a root.
    pub fn command(&self, name: &str) -> Result<Command, String> {
        let mut command = self.launch(&find_in(name, &self.path, &self.all)?)?;
        command
            .env_clear()
            .envs(self.vars())
            .current_dir(self.empty());
        Ok(command)
    }

    /// The sealed variables as a `Command` takes them.
    pub fn vars(&self) -> impl Iterator<Item = (&OsStr, &OsStr)> {
        self.env.iter().map(|(n, v)| (n.as_os_str(), v.as_os_str()))
    }
}

/// Check every kept value (or only `only`) against `roots`, reading a relative path from `cwd`.
fn check_values(
    env: &Env,
    roots: &[PathBuf],
    cwd: &Path,
    only: Option<&str>,
) -> Result<(), String> {
    let context = Context {
        env,
        roots,
        cwd,
        exec_path: &[],
    };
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
    if name != "PATH"
        && context
            .roots
            .iter()
            .any(|root| text.contains(&*root.to_string_lossy()))
    {
        return Err(refuse("it names a path inside the work tree".to_owned()));
    }
    match kind {
        Kind::Plain => Ok(()),
        Kind::Locale if !text.contains('/') => Ok(()),
        Kind::Dir | Kind::Locale => check_file(&text, context),
        Kind::Program => check_program(&text, context),
        Kind::Command => check_command(&text, false, "", context),
    }
    .map_err(refuse)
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

/// Every entry canonical and outside every root, each once. An entry that is empty, relative or
/// reached through a link that dangles is refused; a directory that is simply missing is
/// dropped, so nothing created there later can be found.
fn seal_path(raw: &OsStr, roots: &[PathBuf]) -> Result<Vec<PathBuf>, String> {
    let mut kept: Vec<PathBuf> = Vec::new();
    for entry in std::env::split_paths(raw) {
        if !entry.is_absolute() {
            return Err(format!(
                "PATH entry {} is empty or relative; restack refuses it",
                entry.display()
            ));
        }
        let refused = || {
            format!(
                "PATH entry {} is a dangling link or inside the work tree; restack refuses it",
                entry.display()
            )
        };
        if inside_any(&entry, roots) {
            return Err(refused());
        }
        let Some(resolved) = resolve_entry(&entry).map_err(|()| refused())? else {
            continue;
        };
        if inside_any(&resolved, roots) {
            return Err(refused());
        }
        if !kept.contains(&resolved) {
            kept.push(resolved);
        }
    }
    Ok(kept)
}

/// The canonical `entry`, `None` when it is missing, and an error when a component is a link
/// that does not resolve.
fn resolve_entry(entry: &Path) -> Result<Option<PathBuf>, ()> {
    for ancestor in entry.ancestors() {
        match ancestor.canonicalize() {
            Ok(resolved) => return Ok((ancestor == entry).then_some(resolved)),
            Err(_) if fs::symlink_metadata(ancestor).is_ok() => return Err(()),
            Err(_) => {}
        }
    }
    Ok(None)
}
