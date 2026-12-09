//! Whether a program, a `PATH` entry or a config file lies inside the work tree, and which
//! `git` the operator's `PATH` names.

use std::{
    ffi::{OsStr, OsString},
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

/// The word with `~`, `$NAME` and `${NAME}` expanded from the operator environment. `None` for
/// `~user`, which this refuses to resolve.
fn expand(word: &str, env: &Env) -> Option<String> {
    let home = lookup(env, "HOME").map(|home| home.to_string_lossy().into_owned());
    let mut text = match word.strip_prefix('~') {
        Some(rest) if rest.is_empty() || rest.starts_with('/') => {
            format!("{}{rest}", home.unwrap_or_default())
        }
        Some(_) => return None,
        None => word.to_owned(),
    };
    for _ in 0..16 {
        let Some(at) = text.find('$') else { break };
        let after = &text[at + 1..];
        let (name, length) = if let Some(braced) = after.strip_prefix('{') {
            let name = braced.split('}').next().unwrap_or_default();
            (name.to_owned(), name.len() + 2)
        } else {
            let name: String = after
                .chars()
                .take_while(|c| c.is_ascii_alphanumeric() || *c == '_')
                .collect();
            let length = name.len();
            (name, length)
        };
        let value =
            lookup(env, &name).map_or_else(String::new, |v| v.to_string_lossy().into_owned());
        text.replace_range(at..=at + length, &value);
    }
    Some(text)
}

/// Whether any shell word of `value`, after expansion, names a file inside `root`.
/// A `~user` word counts as inside: it cannot be resolved here, so it is refused.
pub(super) fn points_into(value: &str, root: &Path, env: &Env) -> bool {
    value
        .split(|c: char| c.is_whitespace() || "'\"`;&|()<>=,".contains(c))
        .filter(|word| !word.is_empty())
        .any(|word| match expand(word, env) {
            None => true,
            Some(expanded) => expanded.starts_with('/') && is_inside(Path::new(&expanded), root),
        })
}

/// Refuse a `PATH` that is unset, or holds an empty, relative or work-tree entry.
pub(super) fn refuse_path(env: &Env, root: Option<&Path>) -> Result<(), String> {
    let path = lookup(env, "PATH").ok_or("PATH is unset")?;
    for entry in std::env::split_paths(path) {
        if !entry.is_absolute() {
            return Err(format!(
                "PATH entry {} is empty or relative; restack refuses it",
                entry.display()
            ));
        }
        if root.is_some_and(|root| is_inside(&entry, root)) {
            return Err(format!(
                "PATH entry {} is inside the work tree; restack refuses it",
                entry.display()
            ));
        }
    }
    Ok(())
}

/// The first executable `git` on the (already validated) `PATH`, as an absolute path.
pub(super) fn resolve_git(env: &Env) -> Result<PathBuf, String> {
    let path = lookup(env, "PATH").ok_or("PATH is unset")?;
    std::env::split_paths(path)
        .map(|entry| entry.join("git"))
        .find(|candidate| is_executable(candidate))
        .ok_or_else(|| "git is not on PATH".to_owned())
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
