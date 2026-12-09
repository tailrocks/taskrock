//! Which `git` and which programs the operator's `PATH` and config name, and whether any of
//! them lies inside the work tree.

use std::{
    ffi::{OsStr, OsString},
    fs,
    path::{Path, PathBuf},
};

/// The operator environment, as name and value pairs.
pub(super) type Env = [(OsString, OsString)];

pub(super) fn lookup<'a>(env: &'a Env, name: &str) -> Option<&'a OsStr> {
    env.iter()
        .find(|(have, _)| have == name)
        .map(|(_, value)| value.as_os_str())
}

/// `path` with symlinks resolved. A missing tail is kept after its nearest existing ancestor.
pub(super) fn canonical(path: &Path) -> PathBuf {
    let mut tail = Vec::new();
    let mut head = path;
    loop {
        if let Ok(resolved) = head.canonicalize() {
            return tail.iter().rev().fold(resolved, |acc, part| acc.join(part));
        }
        match (head.parent(), head.file_name()) {
            (Some(parent), Some(name)) => {
                tail.push(name);
                head = parent;
            }
            _ => return path.to_path_buf(),
        }
    }
}

/// Whether `path`, spelled any way, names a file at or below `root`.
pub(super) fn is_inside(path: &Path, root: &Path) -> bool {
    path.starts_with(root) || canonical(path).starts_with(canonical(root))
}

/// The entries of the operator's `PATH`.
fn entries(env: &Env) -> Result<Vec<PathBuf>, String> {
    let path = lookup(env, "PATH").ok_or("PATH is unset")?;
    Ok(std::env::split_paths(path).collect())
}

/// Refuse a `PATH` that is unset, or holds an empty, relative or work-tree entry, or a symlink
/// that dangles. A missing directory that is not a symlink cannot hold a program and is skipped.
pub(super) fn refuse_path(env: &Env, root: &Path) -> Result<(), String> {
    for entry in entries(env)? {
        if !entry.is_absolute() {
            return Err(format!(
                "PATH entry {} is empty or relative; restack refuses it",
                entry.display()
            ));
        }
        let dangling = entry.canonicalize().is_err() && fs::symlink_metadata(&entry).is_ok();
        if dangling || is_inside(&entry, root) {
            return Err(format!(
                "PATH entry {} is a dangling link or inside the work tree; restack refuses it",
                entry.display()
            ));
        }
    }
    Ok(())
}

/// The canonical executable `name` on `dirs`, refused when it lies inside `root`.
pub(super) fn find_in(name: &str, dirs: &[PathBuf], root: &Path) -> Result<PathBuf, String> {
    let found = dirs
        .iter()
        .map(|dir| dir.join(name))
        .find(|candidate| is_executable(candidate))
        .ok_or_else(|| format!("{name} is not on PATH"))?;
    let resolved = found
        .canonicalize()
        .map_err(|error| format!("{name}: {error}"))?;
    if resolved.starts_with(canonical(root)) {
        return Err(format!(
            "{name} resolves to {}, inside the work tree",
            resolved.display()
        ));
    }
    Ok(resolved)
}

/// The `git` the validated `PATH` names, as a canonical absolute path outside `root`.
pub(super) fn resolve_git(env: &Env, root: &Path) -> Result<PathBuf, String> {
    find_in("git", &entries(env)?, root)
}

/// The first word of a program value: an absolute path outside `root`, or a name that the
/// validated `PATH` (then `extra`) resolves to one. `prefix` is put before a bare name.
pub(super) fn resolve_word(
    word: &str,
    prefix: &str,
    env: &Env,
    extra: &[PathBuf],
    root: &Path,
) -> Result<PathBuf, String> {
    let resolved = if word.contains('/') {
        if !Path::new(word).is_absolute() {
            return Err(format!("{word} is a relative path"));
        }
        let resolved = Path::new(word)
            .canonicalize()
            .map_err(|error| format!("{word}: {error}"))?;
        if resolved.starts_with(canonical(root)) {
            return Err(format!("{word} is inside the work tree"));
        }
        resolved
    } else {
        let mut dirs = entries(env)?;
        dirs.extend_from_slice(extra);
        find_in(&format!("{prefix}{word}"), &dirs, root)?
    };
    if resolved.to_string_lossy().contains(char::is_whitespace) {
        return Err(format!("{} contains whitespace", resolved.display()));
    }
    Ok(resolved)
}

/// Characters that make a program value more than a plain argument list.
const SHELL_SYNTAX: &str = "$`\\\"'()<>|&;*?[]{}!#~\n\r";

/// A program value as a plain argument list with its first word resolved to an absolute path.
/// Any shell syntax is refused, because a lexical check of it cannot be complete.
pub(super) fn plain_program(
    value: &str,
    prefix: &str,
    env: &Env,
    extra: &[PathBuf],
    root: &Path,
) -> Result<String, String> {
    if let Some(bad) = value.chars().find(|c| SHELL_SYNTAX.contains(*c)) {
        return Err(format!(
            "{value:?} uses shell syntax ({bad:?}); give a plain command"
        ));
    }
    let mut words = value.split_whitespace();
    let first = words.next().ok_or("the program is empty")?;
    let program = resolve_word(first, prefix, env, extra, root)?;
    Ok(words.fold(program.display().to_string(), |text, word| {
        format!("{text} {word}")
    }))
}

fn is_executable(path: &Path) -> bool {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        path.metadata()
            .is_ok_and(|meta| meta.is_file() && meta.permissions().mode() & 0o111 != 0)
    }
    #[cfg(not(unix))]
    {
        path.is_file()
    }
}
