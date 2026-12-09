//! The one process environment of a restack, built before anything is spawned.
//!
//! `gh` and every Git command run with exactly this map after `env_clear()`. It is an
//! allowlist: a variable that is not named below never reaches a child, whatever it does
//! (`BASH_ENV`, `LD_PRELOAD`, `PYTHONPATH`, `GIT_COMMON_DIR`, …). Each kept value is checked
//! for its kind and refused when it names the work tree. `PATH` is read once, every entry
//! canonical, existing and outside the work tree, and each name keeps its last value, as
//! `Command::envs` would. Children run from an empty directory outside the work tree.

use std::{
    ffi::{OsStr, OsString},
    fs,
    path::{Path, PathBuf},
};

use crate::scratch::Scratch;

use super::program_path::{
    Context, Env, canonical, check_command, check_file, check_program, find_in, is_inside, lookup,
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
}

/// The variables a child may see. `LC_*` names are `Plain` too.
const ALLOWED: [(&str, Kind); 32] = [
    ("PATH", Kind::Plain),
    ("HOME", Kind::Dir),
    ("USER", Kind::Plain),
    ("LOGNAME", Kind::Plain),
    ("LANG", Kind::Plain),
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
        .or_else(|| (name.starts_with("LC_")).then_some(Kind::Plain))
}

/// The sealed environment, the work tree, the resolved `git` and an empty directory to run in.
#[derive(Debug)]
pub struct Sealed {
    env: Vec<(OsString, OsString)>,
    /// The work tree, canonical first, then as the caller spelled it when that differs.
    roots: Vec<PathBuf>,
    path: Vec<PathBuf>,
    git: PathBuf,
    empty: Scratch,
}

impl Sealed {
    /// Seal `env` for the work tree `root`.
    ///
    /// # Errors
    ///
    /// Returns the refusal text when `PATH` is unset or holds an empty, relative, dangling or
    /// work-tree entry, when it names no `git` outside the work tree, or when a kept value
    /// names the work tree or fails the check of its kind.
    pub fn new(env: &[(OsString, OsString)], root: &Path) -> Result<Self, String> {
        let mut roots = vec![canonical(root)];
        if root != roots[0] {
            roots.push(root.to_path_buf());
        }
        let mut sealed: Vec<(OsString, OsString)> = Vec::new();
        for (name, value) in env.iter().filter(|(name, _)| kind(name).is_some()) {
            match sealed.iter_mut().find(|(have, _)| have == name) {
                Some(entry) => entry.1.clone_from(value),
                None => sealed.push((name.clone(), value.clone())),
            }
        }
        let raw = lookup(&sealed, "PATH").ok_or("PATH is unset")?;
        let path = seal_path(raw, &roots[0])?;
        let joined = std::env::join_paths(&path).map_err(|error| format!("PATH: {error}"))?;
        for (name, value) in &mut sealed {
            if name == "PATH" {
                value.clone_from(&joined);
            }
        }
        let empty = empty_dir(&sealed, &roots)?;
        let context = Context {
            env: &sealed,
            roots: &roots,
            cwd: empty.path(),
            exec_path: &[],
        };
        for (name, value) in &sealed {
            check_value(name, value, &context)?;
        }
        let git = find_in("git", &path, &roots)?;
        Ok(Self {
            env: sealed,
            roots,
            path,
            git,
            empty,
        })
    }

    /// Seal the environment of this process for the work tree its cwd is in.
    ///
    /// # Errors
    ///
    /// Returns the refusal text when no work tree is found, or as [`Sealed::new`].
    pub fn inherited() -> Result<Self, String> {
        let root = std::env::current_dir()
            .ok()
            .and_then(|cwd| work_tree_of(&cwd))
            .ok_or_else(no_work_tree)?;
        Self::new(&std::env::vars_os().collect::<Vec<_>>(), &root)
    }

    pub(super) fn env(&self) -> &Env {
        &self.env
    }

    /// The canonical work tree.
    pub(super) fn root(&self) -> &Path {
        &self.roots[0]
    }

    pub(super) fn roots(&self) -> &[PathBuf] {
        &self.roots
    }

    pub(super) fn git(&self) -> &Path {
        &self.git
    }

    /// An empty directory outside the work tree, for a child's cwd.
    #[must_use]
    pub fn empty(&self) -> &Path {
        self.empty.path()
    }

    /// `name` on the sealed `PATH`, as found there, after checking that its canonical path lies
    /// outside the work tree. The name is kept, so a multicall binary still dispatches on it.
    ///
    /// # Errors
    ///
    /// Returns the refusal text when `name` is not found or lies inside the work tree.
    pub fn program(&self, name: &str) -> Result<PathBuf, String> {
        find_in(name, &self.path, &self.roots)
    }

    /// The sealed variables as a `Command` takes them.
    pub fn vars(&self) -> impl Iterator<Item = (&OsStr, &OsStr)> {
        self.env.iter().map(|(n, v)| (n.as_os_str(), v.as_os_str()))
    }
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
        return Err(refuse("it names the work tree".to_owned()));
    }
    match kind {
        Kind::Plain => Ok(()),
        Kind::Dir => check_file(&text, context),
        Kind::Program => check_program(&text, context),
        Kind::Command => check_command(&text, false, "", context),
    }
    .map_err(refuse)
}

/// A fresh empty directory under the sealed `TMPDIR` (or the system one), outside the work tree.
fn empty_dir(env: &Env, roots: &[PathBuf]) -> Result<Scratch, String> {
    let base = lookup(env, "TMPDIR").map_or_else(std::env::temp_dir, PathBuf::from);
    let empty = Scratch::new_in(&base, "restack-empty").map_err(|error| {
        format!(
            "cannot make an empty directory in {}: {error}",
            base.display()
        )
    })?;
    if roots.iter().any(|root| is_inside(empty.path(), root)) {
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

/// The canonical nearest ancestor of `start` that holds `.git` (a file or a directory).
/// Runs no program.
pub(super) fn work_tree_of(start: &Path) -> Option<PathBuf> {
    let start = start.canonicalize().ok()?;
    start
        .ancestors()
        .find(|dir| dir.join(".git").exists())
        .map(Path::to_path_buf)
}

/// Every entry canonical and outside `root`, each once. An entry that is empty, relative or
/// reached through a link that dangles is refused; a directory that is simply missing is
/// dropped, so nothing created there later can be found.
fn seal_path(raw: &OsStr, root: &Path) -> Result<Vec<PathBuf>, String> {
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
        if is_inside(&entry, root) {
            return Err(refused());
        }
        let Some(resolved) = resolve_entry(&entry).map_err(|()| refused())? else {
            continue;
        };
        if resolved.starts_with(root) {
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
