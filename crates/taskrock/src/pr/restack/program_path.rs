//! Whether an operator value (a program, a command line or a file path) stays out of every
//! guarded root: the work trees and Git directories of the repository, and the private
//! repository once it exists.
//!
//! Every path is compared after [`canonical`] follows each link in it, so one resolver judges
//! `PATH` entries, programs, files and the paths a command names. A command is plain words that
//! need no shell reading; anything else is refused rather than interpreted.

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

/// The most links followed in one path, as the kernel limits a lookup.
const MAX_LINKS: usize = 40;

/// The characters a word of a forwarded command may hold. Words are separated by spaces.
fn plain(c: char) -> bool {
    c.is_ascii_alphanumeric() || "_./:@=,+-".contains(c)
}

/// `path` as the system would reach it: every link followed, at every component and at the
/// last one even when its target does not exist yet, relative targets read from the link's
/// directory and `..` applied after the link before it. Then `std::fs::canonicalize` settles
/// the existing prefix (on Windows it also resolves 8.3 names and case); a missing tail is kept
/// as spelled. A relative `path` is only canonicalized.
pub(super) fn canonical(path: &Path) -> PathBuf {
    canonical_prefix(&follow_links(path))
}

fn follow_links(path: &Path) -> PathBuf {
    if !path.is_absolute() {
        return path.to_path_buf();
    }
    let parts = |path: &Path| -> Vec<PathBuf> {
        path.components()
            .rev()
            .map(|part| PathBuf::from(part.as_os_str()))
            .collect()
    };
    let (mut done, mut rest, mut hops) = (PathBuf::new(), parts(path), 0);
    while let Some(part) = rest.pop() {
        match part.components().next() {
            Some(Component::ParentDir) => {
                done.pop();
            }
            Some(Component::CurDir) | None => {}
            Some(Component::Normal(_)) => {
                let next = done.join(&part);
                match std::fs::read_link(&next) {
                    Ok(target) if hops < MAX_LINKS => {
                        hops += 1;
                        if target.is_absolute() {
                            done = PathBuf::new();
                        }
                        rest.extend(parts(&target));
                    }
                    _ => done = next,
                }
            }
            Some(Component::RootDir | Component::Prefix(_)) => done.push(&part),
        }
    }
    done
}

fn canonical_prefix(path: &Path) -> PathBuf {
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

pub(super) fn inside_any(path: &Path, roots: &[PathBuf]) -> bool {
    roots.iter().any(|root| is_inside(path, root))
}

/// A program found on `PATH`: where it was found, and the canonical file it was checked at.
/// It is started by `resolved`, with `found` as its `argv[0]`, so a link swapped after the
/// check changes nothing and a multicall binary still sees its name.
#[derive(Debug, Clone)]
pub(super) struct Program {
    pub(super) found: PathBuf,
    pub(super) resolved: PathBuf,
}

/// `name` on `dirs`, refused when its canonical path lies inside one of `roots`.
pub(super) fn find_in(name: &str, dirs: &[PathBuf], roots: &[PathBuf]) -> Result<Program, String> {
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
    Ok(Program { found, resolved })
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
    if !Path::new(word).is_absolute() {
        return Err(format!("{word} is a relative path"));
    }
    if inside_any(&expand(word, context)?, context.roots) {
        return Err(format!("{word} is inside the work tree"));
    }
    Ok(())
}

/// A command line Git runs through the shell (`core.sshCommand`, `GIT_SSH_COMMAND`, a credential
/// helper). With `bang`, a leading `!` is allowed; `prefix` names a bare helper
/// (`git-credential-<name>`).
///
/// The command must be words of [`plain`] characters separated by spaces, so the shell reads it
/// exactly as split here: no quote, expansion, glob, comment or redirection. The program must
/// resolve outside every root, every path a word names (the part after `=` and an attached
/// option letter included) must lie outside them, and no root may be spelled in the text.
pub(super) fn check_command(
    value: &str,
    bang: bool,
    prefix: &str,
    context: &Context<'_>,
) -> Result<(), String> {
    let (prefix, body) = match value.strip_prefix('!') {
        Some(rest) if bang => ("", rest),
        _ => (prefix, value),
    };
    if let Some(bad) = body.chars().find(|c| *c != ' ' && !plain(*c)) {
        return Err(format!(
            "{value:?} uses {bad:?}; a forwarded command is plain words of [A-Za-z0-9_./:@=,+-], \
             so put what it needs in a script outside the work tree and name that script \
             (for ssh, GIT_SSH=<script>)"
        ));
    }
    let words: Vec<&str> = body.split(' ').filter(|word| !word.is_empty()).collect();
    let (first, rest) = words.split_first().ok_or("the program is empty")?;
    program_word(first, prefix, context)?;
    for word in rest {
        for part in word.split('=') {
            let part = operand(part);
            if part.contains('/') && inside_any(&expand(part, context)?, context.roots) {
                return Err(format!("{part} in {word} is inside the work tree"));
            }
        }
    }
    for root in context.roots {
        if body.contains(&*root.to_string_lossy()) {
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
            .filter(|tail| tail.contains('/'))
            .unwrap_or(part),
        _ => part,
    }
}
