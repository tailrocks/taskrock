//! Whether an operator path (a `PATH` entry, a program or a file) stays out of every guarded
//! root: the work trees and Git directories of the repository.
//!
//! A path is inside a root when, after [`canonical`] follows each link in it, one of its
//! directories is the same file as the root: the same device and inode, however either is
//! spelled (a macOS firmlink, another case, `..`, a link).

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
}

/// The most links followed in one path, as the kernel limits a lookup.
const MAX_LINKS: usize = 40;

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

/// Whether `path`, spelled any way, names a file at or below one of `roots`: some existing
/// directory on its canonical parent chain is the same file as a root.
pub(super) fn inside_any(path: &Path, roots: &[PathBuf]) -> bool {
    let resolved = canonical(path);
    let ids: Vec<FileId> = roots.iter().filter_map(|root| file_id(root)).collect();
    resolved
        .ancestors()
        .filter_map(file_id)
        .any(|id| ids.contains(&id))
        || roots
            .iter()
            .any(|root| path.starts_with(root) || resolved.starts_with(canonical(root)))
}

/// A file's device and inode.
type FileId = (u64, u64);

#[cfg(unix)]
fn file_id(path: &Path) -> Option<FileId> {
    use std::os::unix::fs::MetadataExt;
    std::fs::metadata(path)
        .ok()
        .map(|meta| (meta.dev(), meta.ino()))
}

#[cfg(not(unix))]
fn file_id(_: &Path) -> Option<FileId> {
    None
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

/// A file Git opens or a directory it reads: absolute or `~/`, and outside every root.
pub(super) fn check_file(value: &str, context: &Context<'_>) -> Result<(), String> {
    if !(Path::new(value).is_absolute() || value == "~" || value.starts_with("~/")) {
        return Err(format!("{value:?} is not an absolute path"));
    }
    let path = match value.strip_prefix('~') {
        Some(rest) => {
            let home = lookup(context.env, "HOME").ok_or("~ needs HOME")?;
            PathBuf::from(format!("{}{rest}", Path::new(home).display()))
        }
        None => PathBuf::from(value),
    };
    if inside_any(&path, context.roots) {
        return Err(format!("{value:?} is inside the work tree"));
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

/// Every entry canonical and outside every root, each once. An entry that is empty, relative or
/// reached through a link that dangles is refused; a directory that is simply missing is
/// dropped, so nothing created there later can be found.
pub(super) fn seal_path(raw: &OsStr, roots: &[PathBuf]) -> Result<Vec<PathBuf>, String> {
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
            Err(_) if std::fs::symlink_metadata(ancestor).is_ok() => return Err(()),
            Err(_) => {}
        }
    }
    Ok(None)
}
