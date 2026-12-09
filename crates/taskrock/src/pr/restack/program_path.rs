//! Which programs a program value names, and whether any of them, or any file they are given,
//! lies inside the work tree.

use std::{
    ffi::{OsStr, OsString},
    path::{Path, PathBuf},
};

/// The operator environment, as name and value pairs.
pub(super) type Env = [(OsString, OsString)];

pub(super) fn lookup<'a>(env: &'a Env, name: &str) -> Option<&'a OsStr> {
    env.iter()
        .rev()
        .find(|(have, _)| have == name)
        .map(|(_, value)| value.as_os_str())
}

/// Where programs are looked for, and what must stay out of.
pub(super) struct Context<'a> {
    /// The sealed environment: its `PATH` is already checked.
    pub(super) env: &'a Env,
    pub(super) root: &'a Path,
    /// The directory of Git's own helpers, searched for `git-credential-<name>`.
    pub(super) exec_path: &'a [PathBuf],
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

fn path_entries(context: &Context<'_>) -> Result<Vec<PathBuf>, String> {
    let path = lookup(context.env, "PATH").ok_or("PATH is unset")?;
    Ok(std::env::split_paths(path).collect())
}

/// A word that names a program: an absolute path outside the tree, or a name that the sealed
/// `PATH` (then, for a credential helper, Git's exec path) resolves to one.
pub(super) fn resolve_word(
    word: &str,
    prefix: &str,
    context: &Context<'_>,
) -> Result<PathBuf, String> {
    if word.contains('/') {
        let path = Path::new(word);
        if !path.is_absolute() {
            return Err(format!("{word} is a relative path"));
        }
        let resolved = path
            .canonicalize()
            .map_err(|error| format!("{word}: {error}"))?;
        if is_inside(&resolved, context.root) {
            return Err(format!("{word} is inside the work tree"));
        }
        return Ok(resolved);
    }
    let mut dirs = path_entries(context)?;
    if !prefix.is_empty() {
        dirs.extend_from_slice(context.exec_path);
    }
    find_in(&format!("{prefix}{word}"), &dirs, context.root)
}

/// A variable that is one program path (`GIT_SSH`, `GIT_ASKPASS`): never split into words.
pub(super) fn single_program(value: &str, context: &Context<'_>) -> Result<PathBuf, String> {
    if value.is_empty() {
        return Err("the program is empty".to_owned());
    }
    resolve_word(value, "", context)
}

/// Characters that make a program value more than a plain argument list.
const SHELL_SYNTAX: &str = "$`\\\"'()<>|&;*?[]{}#~\n\r";

/// Refuse a word, or any part of it after `=`, that is a path Git or the program would open
/// from inside the tree: a path with `/` must be absolute and outside it, and a bare name must
/// not exist relative to it.
fn check_operand(word: &str, context: &Context<'_>) -> Result<(), String> {
    for part in word.split('=') {
        let part = operand(part);
        if part.contains('/') {
            let path = Path::new(part);
            if !path.is_absolute() {
                return Err(format!("{part} in {word} is a relative path"));
            }
            if is_inside(path, context.root) {
                return Err(format!("{part} in {word} is inside the work tree"));
            }
        } else if !part.is_empty() && context.root.join(part).symlink_metadata().is_ok() {
            return Err(format!("{part} in {word} names a path in the work tree"));
        }
    }
    Ok(())
}

/// A program value as a plain argument list. Its first word resolves to an absolute path, and
/// every other word passes `check_operand`. With `bang`, a leading `!` (a shell command, as
/// `gh auth setup-git` writes) is kept. Shell syntax is refused, because a lexical check of it
/// cannot be complete.
pub(super) fn plain_program(
    value: &str,
    prefix: &str,
    bang: bool,
    context: &Context<'_>,
) -> Result<String, String> {
    if let Some(bad) = value.chars().find(|c| SHELL_SYNTAX.contains(*c)) {
        return Err(format!(
            "{value:?} uses shell syntax ({bad:?}); give a plain command"
        ));
    }
    let (lead, body) = match value.strip_prefix('!') {
        Some(rest) if bang => ("!", rest),
        _ => ("", value),
    };
    let mut words = body.split_whitespace();
    let first = words.next().ok_or("the program is empty")?;
    let program = resolve_word(first, if lead.is_empty() { prefix } else { "" }, context)?;
    if program.to_string_lossy().contains(char::is_whitespace) {
        return Err(format!("{} contains whitespace", program.display()));
    }
    let mut text = format!("{lead}{}", program.display());
    for word in words {
        check_operand(word, context)?;
        text = format!("{text} {word}");
    }
    Ok(text)
}

/// A credential helper: empty (it resets the list), `!<command>`, an absolute program, or a bare
/// name that becomes the absolute `git-credential-<name>`, so Git looks nowhere else.
pub(super) fn credential_helper(value: &str, context: &Context<'_>) -> Result<String, String> {
    if value.is_empty() {
        return Ok(String::new());
    }
    let bare = !value.starts_with('!')
        && !value
            .split_whitespace()
            .next()
            .unwrap_or_default()
            .contains('/');
    plain_program(
        value,
        if bare { "git-credential-" } else { "" },
        true,
        context,
    )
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

/// `-F/path` is the path `/path`: an attached option letter is not part of it.
fn operand(part: &str) -> &str {
    match part.strip_prefix('-') {
        Some(rest) if !rest.starts_with('-') => rest
            .get(1..)
            .filter(|tail| tail.contains('/'))
            .unwrap_or(part),
        _ => part,
    }
}
