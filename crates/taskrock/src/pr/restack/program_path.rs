//! Whether an operator value (a program, a command line or a file path) stays out of every
//! guarded root: the work tree, and the private repository once it exists.
//!
//! A value is checked as the shell that Git starts would read it, and then passed on unchanged,
//! so a program keeps the name it was given (a multicall binary dispatches on it).

use std::{
    ffi::{OsStr, OsString},
    path::{Component, Path, PathBuf},
};

/// The operator environment, as name and value pairs.
pub(super) type Env = [(OsString, OsString)];

pub(super) fn lookup<'a>(env: &'a Env, name: &str) -> Option<&'a OsStr> {
    env.iter()
        .rev()
        .find(|(have, _)| have == name)
        .map(|(_, value)| value.as_os_str())
}

/// Where programs are looked for, and what they must stay out of.
pub(super) struct Context<'a> {
    /// The sealed environment: its `PATH` is already checked, and `HOME` expands `~`.
    pub(super) env: &'a Env,
    /// Every guarded root, canonical.
    pub(super) roots: &'a [PathBuf],
    /// The empty directory a command runs from: a relative path is read from it.
    pub(super) cwd: &'a Path,
    /// The directory of Git's own helpers, searched for `git-credential-<name>`.
    pub(super) exec_path: &'a [PathBuf],
}

/// Characters a forwarded command may not hold: the shell would expand or split on them.
const BANNED: &str = "$`*?[;|&<>\\{}\n\r";

/// `path` with symlinks and `..` resolved by `std::fs::canonicalize`, which on Windows also
/// resolves 8.3 names and case. A missing tail cannot run or be read, so it is kept as spelled
/// after its nearest existing ancestor.
pub(super) fn canonical(path: &Path) -> PathBuf {
    let mut tail = Vec::new();
    let mut head = path;
    loop {
        if let Ok(resolved) = std::fs::canonicalize(head) {
            return tail
                .iter()
                .rev()
                .fold(resolved, |acc: PathBuf, part| match part {
                    Component::ParentDir => acc.parent().map_or(acc.clone(), Path::to_path_buf),
                    Component::CurDir => acc,
                    other => acc.join(other),
                });
        }
        match (head.parent(), head.components().next_back()) {
            (Some(parent), Some(last)) => {
                tail.push(last);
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

fn inside_any(path: &Path, roots: &[PathBuf]) -> bool {
    roots.iter().any(|root| is_inside(path, root))
}

/// `name` on `dirs` as it was found (not canonical), refused when its canonical path lies inside
/// one of `roots`.
pub(super) fn find_in(name: &str, dirs: &[PathBuf], roots: &[PathBuf]) -> Result<PathBuf, String> {
    let found = dirs
        .iter()
        .map(|dir| dir.join(name))
        .find(|candidate| is_executable(candidate))
        .ok_or_else(|| format!("{name} is not on PATH"))?;
    let resolved = found
        .canonicalize()
        .map_err(|error| format!("{name}: {error}"))?;
    if inside_any(&resolved, roots) {
        return Err(format!(
            "{name} resolves to {}, inside the work tree",
            resolved.display()
        ));
    }
    Ok(found)
}

/// `~` and `~/…` expanded with the sealed `HOME`; a relative path read from the empty cwd.
fn expand(word: &str, context: &Context<'_>) -> Result<PathBuf, String> {
    let path = match word.strip_prefix('~') {
        Some(rest) if rest.is_empty() || rest.starts_with('/') => {
            let home = lookup(context.env, "HOME").ok_or("~ needs HOME")?;
            PathBuf::from(format!("{}{rest}", Path::new(home).display()))
        }
        Some(_) => return Err(format!("{word}: only ~ and ~/ are expanded")),
        None => PathBuf::from(word),
    };
    Ok(if path.is_absolute() {
        path
    } else {
        context.cwd.join(path)
    })
}

/// A file Git opens or a directory it reads: absolute or `~/`, and outside every root.
pub(super) fn check_file(value: &str, context: &Context<'_>) -> Result<(), String> {
    if !(Path::new(value).is_absolute() || value == "~" || value.starts_with("~/")) {
        return Err(format!("{value:?} is not an absolute path"));
    }
    let path = expand(value, context)?;
    if inside_any(&path, context.roots) {
        return Err(format!("{value:?} is inside the work tree"));
    }
    Ok(())
}

/// One program path, never split: absolute or `~/` and outside every root, or a name that the
/// sealed `PATH` resolves outside them. A program that does not exist cannot run, so it passes.
pub(super) fn check_program(value: &str, context: &Context<'_>) -> Result<(), String> {
    if value.contains('/') {
        return check_file(value, context);
    }
    match program_word(value, "", context) {
        Err(why) if why.ends_with("is not on PATH") => Ok(()),
        other => other,
    }
}

fn program_word(word: &str, prefix: &str, context: &Context<'_>) -> Result<(), String> {
    if word.is_empty() {
        return Err("the program is empty".to_owned());
    }
    if !word.contains('/') {
        let path = lookup(context.env, "PATH").ok_or("PATH is unset")?;
        let mut dirs: Vec<PathBuf> = std::env::split_paths(path).collect();
        if !prefix.is_empty() {
            dirs.extend_from_slice(context.exec_path);
        }
        return find_in(&format!("{prefix}{word}"), &dirs, context.roots).map(drop);
    }
    if !(Path::new(word).is_absolute() || word.starts_with("~/")) {
        return Err(format!("{word} is a relative path"));
    }
    if inside_any(&expand(word, context)?, context.roots) {
        return Err(format!("{word} is inside the work tree"));
    }
    Ok(())
}

/// The words of `text` after quote removal, as the shell splits them. Unbalanced quotes fail.
fn words(text: &str) -> Result<Vec<String>, String> {
    let (mut words, mut word, mut quote, mut open) = (Vec::new(), String::new(), None, false);
    for c in text.chars() {
        match (quote, c) {
            (None, '\'' | '"') => (quote, open) = (Some(c), true),
            (Some(q), _) if c == q => quote = None,
            (None, _) if c.is_whitespace() => {
                if open || !word.is_empty() {
                    words.push(std::mem::take(&mut word));
                }
                open = false;
            }
            _ => word.push(c),
        }
    }
    if quote.is_some() {
        return Err(format!("{text:?} has an unbalanced quote"));
    }
    if open || !word.is_empty() {
        words.push(word);
    }
    Ok(words)
}

/// A command line Git runs through the shell (`core.sshCommand`, `GIT_SSH_COMMAND`, a credential
/// helper). With `bang`, a leading `!` is allowed; `prefix` names a bare helper
/// (`git-credential-<name>`). The program must resolve outside every root, every path an
/// argument names must lie outside them, and no root may be spelled in the text.
pub(super) fn check_command(
    value: &str,
    bang: bool,
    prefix: &str,
    context: &Context<'_>,
) -> Result<(), String> {
    if let Some(bad) = value.chars().find(|c| BANNED.contains(*c)) {
        return Err(format!(
            "{value:?} uses shell syntax ({bad:?}); give a plain command"
        ));
    }
    let (prefix, body) = match value.strip_prefix('!') {
        Some(rest) if bang => ("", rest),
        _ => (prefix, value),
    };
    let words = words(body)?;
    let (first, rest) = words.split_first().ok_or("the program is empty")?;
    program_word(first, prefix, context)?;
    for word in rest {
        for part in word.split('=') {
            let part = operand(part);
            if part.contains('/') || part.starts_with('~') {
                let path = expand(part, context)?;
                if inside_any(&path, context.roots) {
                    return Err(format!("{part} in {word} is inside the work tree"));
                }
            }
        }
    }
    let text = words.join(" ");
    for root in context.roots {
        if text.contains(&*root.to_string_lossy()) {
            return Err(format!("{value:?} names the work tree"));
        }
    }
    Ok(())
}

pub(super) fn is_executable(path: &Path) -> bool {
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
            .filter(|tail| tail.contains('/') || tail.starts_with('~'))
            .unwrap_or(part),
        _ => part,
    }
}
