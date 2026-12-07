use std::path::{Path, PathBuf};

use crate::error::Error;

use super::Git;

pub(super) fn required_root(git: &dyn Git) -> Result<PathBuf, Error> {
    let (success, mut bytes) = git
        .run_bytes(&["rev-parse", "--show-toplevel"])
        .map_err(Error::Refused)?;
    if !success {
        return Err(Error::Refused(
            "git rev-parse --show-toplevel failed".to_owned(),
        ));
    }
    if bytes.last() == Some(&b'\n') {
        bytes.pop();
    }
    let root = path_from_bytes(&bytes);
    if bytes.is_empty() || !root.is_absolute() {
        return Err(Error::Refused(
            "git rev-parse must return an absolute repository root".to_owned(),
        ));
    }
    Ok(root)
}

pub(super) fn changed_paths(
    git: &dyn Git,
    parent: &str,
    old: &str,
    other: &str,
) -> Result<Vec<u8>, Error> {
    let mut paths = command_bytes(git, &["diff", "-z", "--name-only", old, other])?;
    let range = format!("{parent}..{old}");
    let commits = command_bytes(
        git,
        &[
            "log",
            "-z",
            "--name-only",
            "--format=",
            "--no-renames",
            &range,
        ],
    )?;
    if !paths.is_empty() && !commits.is_empty() && paths.last() != Some(&0) {
        paths.push(0);
    }
    paths.extend(commits);
    Ok(paths)
}

pub(super) fn refuse_ignored_collisions(
    git: &dyn Git,
    root: &Path,
    changed: &[u8],
) -> Result<(), Error> {
    let paths = nul_entries(changed);
    if paths.iter().any(|path| invalid_path(path)) {
        return Err(Error::Refused(
            "invalid path changed by the target branch".to_owned(),
        ));
    }
    let ignored = command_bytes(
        git,
        &[
            "ls-files",
            "-z",
            "--others",
            "--ignored",
            "--exclude-standard",
            "--directory",
        ],
    )?;
    let tracked = command_bytes(git, &["ls-files", "-z"])?;
    let ignored = nul_entries(&ignored);
    let tracked = nul_entries(&tracked);
    if paths.iter().any(|path| {
        parent_is_symlink(root, path)
            || ignored_collision(path, &ignored)
            || metadata_collision(root, path, &tracked)
    }) {
        return Err(Error::Refused(
            "ignored files collide with paths changed by the target branch".to_owned(),
        ));
    }
    Ok(())
}

pub(super) fn command_bytes(git: &dyn Git, args: &[&str]) -> Result<Vec<u8>, Error> {
    match git.run_bytes(args) {
        Ok((true, bytes)) => Ok(bytes),
        Ok((false, _)) => Err(Error::Refused(format!("git {} failed", args.join(" ")))),
        Err(error) => Err(Error::Refused(error)),
    }
}

fn nul_entries(bytes: &[u8]) -> Vec<&[u8]> {
    bytes
        .split(|byte| *byte == 0)
        .filter(|entry| !entry.is_empty())
        .collect()
}

fn invalid_path(path: &[u8]) -> bool {
    path.contains(&b'\\')
        || path_from_bytes(path).is_absolute()
        || path.is_empty()
        || path.split(|byte| *byte == b'/').any(|component| {
            component.is_empty() || component == b".." || windows_invalid_component(component)
        })
}

fn windows_invalid_component(component: &[u8]) -> bool {
    if component.contains(&b':') || matches!(component.last(), Some(b'.' | b' ')) {
        return true;
    }
    let stem = component
        .split(|byte| *byte == b'.')
        .next()
        .unwrap_or(component);
    let stem = stem.to_ascii_uppercase();
    matches!(stem.as_slice(), b"CON" | b"PRN" | b"AUX" | b"NUL")
        || [b"COM".as_slice(), b"LPT".as_slice()].iter().any(|prefix| {
            stem.strip_prefix(*prefix)
                .is_some_and(|suffix| suffix.len() == 1 && (b'1'..=b'9').contains(&suffix[0]))
        })
}

fn ignored_collision(path: &[u8], ignored: &[&[u8]]) -> bool {
    ignored.iter().any(|entry| {
        let trimmed = entry.strip_suffix(b"/").unwrap_or(entry);
        path == *entry
            || path == trimmed
            || (entry.ends_with(b"/") && path.starts_with(entry))
            || path
                .strip_prefix(*entry)
                .is_some_and(|rest| rest.starts_with(b"/"))
    })
}

fn parent_is_symlink(root: &Path, path: &[u8]) -> bool {
    let components: Vec<_> = path.split(|byte| *byte == b'/').collect();
    let mut prefix_path = root.to_path_buf();
    for component in components.iter().take(components.len().saturating_sub(1)) {
        prefix_path.push(path_from_bytes(component));
        if std::fs::symlink_metadata(&prefix_path)
            .is_ok_and(|metadata| metadata.file_type().is_symlink())
        {
            return true;
        }
    }
    false
}

fn metadata_collision(root: &Path, path: &[u8], tracked: &[&[u8]]) -> bool {
    let mut prefix = Vec::new();
    let components: Vec<_> = path.split(|byte| *byte == b'/').collect();
    let mut prefix_path = root.to_path_buf();
    for (index, component) in components.iter().enumerate() {
        if !prefix.is_empty() {
            prefix.push(b'/');
        }
        prefix.extend_from_slice(component);
        let is_tracked = tracked.contains(&prefix.as_slice());
        let tracked_directory = index + 1 < components.len()
            && tracked.iter().any(|entry| {
                entry
                    .strip_prefix(prefix.as_slice())
                    .is_some_and(|rest| rest.starts_with(b"/"))
            });
        prefix_path.push(path_from_bytes(component));
        if std::fs::symlink_metadata(&prefix_path).is_ok() && !is_tracked && !tracked_directory {
            return true;
        }
    }
    false
}

#[cfg(unix)]
fn path_from_bytes(bytes: &[u8]) -> PathBuf {
    use std::os::unix::ffi::OsStrExt;
    PathBuf::from(std::ffi::OsStr::from_bytes(bytes))
}

#[cfg(not(unix))]
fn path_from_bytes(bytes: &[u8]) -> PathBuf {
    PathBuf::from(String::from_utf8_lossy(bytes).into_owned())
}
