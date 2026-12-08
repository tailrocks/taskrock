use std::ffi::OsString;
#[cfg(unix)]
use std::os::unix::ffi::OsStringExt;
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
    let mut paths = command_bytes(
        git,
        &[
            "diff",
            "--ignore-submodules=none",
            "-z",
            "--name-only",
            old,
            other,
        ],
    )?;
    let range = format!("{parent}..{old}");
    let commits = command_bytes(
        git,
        &[
            "log",
            "--ignore-submodules=none",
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

pub(super) fn refuse_hidden_tracked_edits(
    git: &dyn Git,
    parent: &str,
    old: &str,
) -> Result<(), Error> {
    let _changed = command_bytes(
        git,
        &[
            "log",
            "-z",
            "--name-only",
            "--format=",
            "--no-renames",
            &format!("{parent}..{old}"),
        ],
    )?;
    let marked = command_bytes(git, &["ls-files", "-v", "-z"])?;
    let marked = marked.split(|byte| *byte == 0).filter_map(|entry| {
        entry
            .strip_prefix(b"h ")
            .or_else(|| entry.strip_prefix(b"S "))
            .or_else(|| entry.strip_prefix(b"s "))
    });
    for path in marked {
        if local_path_differs(git, old, path)? {
            let name = String::from_utf8_lossy(path);
            return Err(Error::Refused(format!(
                "tracked path {name} has hidden local changes"
            )));
        }
    }
    Ok(())
}

fn local_path_differs(git: &dyn Git, old: &str, path: &[u8]) -> Result<bool, Error> {
    #[cfg(unix)]
    let path = OsString::from_vec(path.to_vec());
    #[cfg(not(unix))]
    let path = OsString::from(String::from_utf8_lossy(path).into_owned());
    let (success, hash) = git
        .run_os_bytes(&[
            OsString::from("hash-object"),
            OsString::from("--"),
            path.clone(),
        ])
        .map_err(Error::Refused)?;
    if !success {
        return Ok(true);
    }
    let hash = String::from_utf8_lossy(&hash).trim().to_owned();
    let (success, tree) = git
        .run_os_bytes(&[
            OsString::from("ls-tree"),
            OsString::from("-z"),
            OsString::from(old),
            OsString::from("--"),
            path,
        ])
        .map_err(Error::Refused)?;
    if !success {
        return Ok(true);
    }
    let Some(header) = tree.split(|byte| *byte == b'\t').next() else {
        return Ok(true);
    };
    let Some(expected) = header.split(|byte| *byte == b' ').nth(2) else {
        return Ok(true);
    };
    Ok(expected != hash.as_bytes())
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
    let ignore_case = config_enabled(git, "core.ignorecase")?;
    let precompose = config_enabled(git, "core.precomposeunicode")?;
    if let Some(path) = paths.iter().find(|path| {
        parent_is_symlink(root, path)
            || ignored_collision_configured(path, &ignored, ignore_case, precompose)
            || metadata_collision(root, path, &tracked)
    }) {
        let conservative_unicode = (ignore_case || precompose)
            && (!path.is_ascii() || ignored.iter().any(|entry| !entry.is_ascii()));
        let note = if conservative_unicode {
            " (non-ASCII path comparison is conservative; Unicode normalization is unavailable)"
        } else {
            ""
        };
        return Err(Error::Refused(format!(
            "ignored files collide with path changed by the target branch: {}{note}",
            String::from_utf8_lossy(path),
        )));
    }
    Ok(())
}

fn config_enabled(git: &dyn Git, key: &str) -> Result<bool, Error> {
    match git.run_bytes(&["config", "--bool", "--get", key]) {
        Ok((true, value)) => Ok(value.starts_with(b"true")),
        Ok((false, _)) => Ok(false),
        Err(error) => Err(Error::Refused(error)),
    }
}

fn ignored_collision_configured(
    path: &[u8],
    ignored: &[&[u8]],
    ignore_case: bool,
    precompose: bool,
) -> bool {
    if ignored_collision(path, ignored) {
        return true;
    }
    ignored.iter().any(|entry| {
        let trimmed = entry.strip_suffix(b"/").unwrap_or(entry);
        let unicode = !path.is_ascii() || !trimmed.is_ascii();
        if unicode && (ignore_case || precompose) {
            return true;
        }
        ignore_case && ignored_collision(&ascii_lowercase(path), &[&ascii_lowercase(trimmed)])
    })
}

fn ascii_lowercase(bytes: &[u8]) -> Vec<u8> {
    bytes.iter().map(u8::to_ascii_lowercase).collect()
}

pub(super) fn refuse_changed_submodule_edits(
    git: &dyn Git,
    parent: &str,
    old: &str,
    changed: &[u8],
) -> Result<(), Error> {
    let mut gitlinks = Vec::new();
    for revision in [old, parent] {
        let tree = command_bytes(git, &["ls-tree", "-r", "-z", revision])?;
        gitlinks.extend(nul_entries(&tree).into_iter().filter_map(|entry| {
            let separator = entry.iter().position(|byte| *byte == b'\t')?;
            entry[..separator]
                .starts_with(b"160000 commit ")
                .then(|| entry[separator + 1..].to_vec())
        }));
    }
    for path in nul_entries(changed) {
        if gitlinks.iter().any(|gitlink| gitlink == path) {
            refuse_dirty_submodule(git, path)?;
        }
    }
    Ok(())
}

fn refuse_dirty_submodule(git: &dyn Git, path: &[u8]) -> Result<(), Error> {
    let path = path_from_bytes(path).into_os_string();
    let name = path.to_string_lossy().into_owned();
    let args = [
        OsString::from("-C"),
        path,
        OsString::from("status"),
        OsString::from("--porcelain"),
        OsString::from("--ignored=matching"),
        OsString::from("--ignore-submodules=none"),
        OsString::from("--untracked-files=all"),
    ];
    let (success, status) = git.run_os_bytes(&args).map_err(Error::Refused)?;
    if !success || !status.is_empty() {
        return Err(Error::Refused(format!(
            "submodule {name} has local changes or ignored files"
        )));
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

pub(super) fn ignored_collision(path: &[u8], ignored: &[&[u8]]) -> bool {
    ignored.iter().any(|entry| {
        let trimmed = entry.strip_suffix(b"/").unwrap_or(entry);
        path == *entry
            || path == trimmed
            || (entry.ends_with(b"/") && path.starts_with(entry))
            || path
                .strip_prefix(*entry)
                .is_some_and(|rest| rest.starts_with(b"/"))
            || trimmed
                .strip_prefix(path)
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
