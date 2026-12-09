//! The one process environment of a restack, built before anything is spawned.
//!
//! `gh` and every Git command run with exactly this map after `env_clear()`: `PATH` read once,
//! every entry canonical, existing and outside the work tree; the variables that move Git to
//! other files removed; each name once, the last value winning as `Command::envs` would keep
//! it. `git` and `gh` are resolved to absolute paths on that `PATH`.

use std::{
    ffi::{OsStr, OsString},
    fs,
    path::{Path, PathBuf},
};

use super::program_path::{Env, canonical, find_in, is_inside, lookup};

/// Variables that move Git to other files or helpers. No command ever sees them.
const REDIRECTING: [&str; 5] = [
    "GIT_CONFIG",
    "GIT_EXEC_PATH",
    "GIT_DIR",
    "GIT_WORK_TREE",
    "GIT_INDEX_FILE",
];

/// The sealed environment, the canonical work tree and the resolved `git`.
#[derive(Debug, Clone)]
pub struct Sealed {
    env: Vec<(OsString, OsString)>,
    root: PathBuf,
    path: Vec<PathBuf>,
    git: PathBuf,
}

impl Sealed {
    /// Seal `env` for the work tree `root`.
    ///
    /// # Errors
    ///
    /// Returns the refusal text when `PATH` is unset, holds an empty, relative, dangling or
    /// work-tree entry, or does not name a `git` outside the work tree.
    pub fn new(env: &[(OsString, OsString)], root: &Path) -> Result<Self, String> {
        let root = canonical(root);
        let mut sealed: Vec<(OsString, OsString)> = Vec::new();
        for (name, value) in env {
            if redirecting(name) || injects_config(name) {
                continue;
            }
            match sealed.iter_mut().find(|(have, _)| have == name) {
                Some(entry) => entry.1.clone_from(value),
                None => sealed.push((name.clone(), value.clone())),
            }
        }
        let raw = lookup(&sealed, "PATH").ok_or("PATH is unset")?;
        let path = seal_path(raw, &root)?;
        let joined = std::env::join_paths(&path).map_err(|error| format!("PATH: {error}"))?;
        for (name, value) in &mut sealed {
            if name == "PATH" {
                value.clone_from(&joined);
            }
        }
        let git = find_in("git", &path, &root)?;
        Ok(Self {
            env: sealed,
            root,
            path,
            git,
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

    pub(super) fn root(&self) -> &Path {
        &self.root
    }

    pub(super) fn git(&self) -> &Path {
        &self.git
    }

    /// The canonical absolute `name` on the sealed `PATH`, outside the work tree.
    ///
    /// # Errors
    ///
    /// Returns the refusal text when `name` is not found or lies inside the work tree.
    pub fn program(&self, name: &str) -> Result<PathBuf, String> {
        find_in(name, &self.path, &self.root)
    }

    /// The sealed variables as a `Command` takes them.
    pub fn vars(&self) -> impl Iterator<Item = (&OsStr, &OsStr)> {
        self.env.iter().map(|(n, v)| (n.as_os_str(), v.as_os_str()))
    }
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

fn redirecting(name: &OsStr) -> bool {
    REDIRECTING.contains(&name.to_string_lossy().as_ref())
}

/// Settings injected through the environment, which an empty config file does not stop.
fn injects_config(name: &OsStr) -> bool {
    let name = name.to_string_lossy();
    matches!(name.as_ref(), "GIT_CONFIG_COUNT" | "GIT_CONFIG_PARAMETERS")
        || name.starts_with("GIT_CONFIG_KEY_")
        || name.starts_with("GIT_CONFIG_VALUE_")
}
