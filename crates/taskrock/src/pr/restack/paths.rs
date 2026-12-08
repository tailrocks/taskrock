use std::ffi::OsString;
use std::fs;
#[cfg(unix)]
use std::os::unix::ffi::OsStringExt;
use std::path::PathBuf;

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
        let (skip_worktree, path) = if let Some(path) = entry.strip_prefix(b"S ") {
            (true, path)
        } else {
            (
                false,
                entry
                    .strip_prefix(b"h ")
                    .or_else(|| entry.strip_prefix(b"s "))?,
            )
        };
        Some((skip_worktree, path))
    });
    for (skip_worktree, path) in marked {
        if local_path_differs(git, old, path, skip_worktree)? {
            let name = String::from_utf8_lossy(path);
            return Err(Error::Refused(format!(
                "tracked path {name} has hidden local changes"
            )));
        }
    }
    Ok(())
}

pub(super) fn refuse_hidden_submodule_edits(
    git: &dyn Git,
    path: &OsString,
    name: &str,
) -> Result<(), Error> {
    let marked = submodule_bytes(git, path, &["ls-files", "-v", "-z"])?;
    for entry in marked.split(|byte| *byte == 0) {
        if !(entry.starts_with(b"h ") || entry.starts_with(b"s ") || entry.starts_with(b"S ")) {
            continue;
        }
        let Some(file) = entry.get(2..) else { continue };
        let hash = submodule_bytes_os(git, path, &["hash-object", "--"], file)?;
        let index = submodule_bytes_os(git, path, &["ls-files", "-s", "-z", "--"], file)?;
        let expected = index.split(|byte| *byte == b' ').nth(1).unwrap_or_default();
        if hash.trim_ascii() != expected {
            return Err(Error::Refused(format!(
                "submodule {name} has hidden tracked changes"
            )));
        }
    }
    Ok(())
}

fn submodule_bytes(git: &dyn Git, path: &OsString, args: &[&str]) -> Result<Vec<u8>, Error> {
    let mut command = vec![OsString::from("-C"), path.clone()];
    command.extend(args.iter().map(OsString::from));
    let (success, bytes) = git.run_os_bytes(&command).map_err(Error::Refused)?;
    if success {
        Ok(bytes)
    } else {
        Err(Error::Refused(
            "cannot inspect hidden submodule edits".to_owned(),
        ))
    }
}

fn submodule_bytes_os(
    git: &dyn Git,
    path: &OsString,
    args: &[&str],
    file: &[u8],
) -> Result<Vec<u8>, Error> {
    let mut command = vec![OsString::from("-C"), path.clone()];
    command.extend(args.iter().map(OsString::from));
    command.push(path_from_bytes(file).into_os_string());
    let (success, bytes) = git.run_os_bytes(&command).map_err(Error::Refused)?;
    if success {
        Ok(bytes)
    } else {
        Err(Error::Refused(
            "cannot inspect hidden submodule edits".to_owned(),
        ))
    }
}

fn local_path_differs(
    git: &dyn Git,
    old: &str,
    path: &[u8],
    skip_worktree: bool,
) -> Result<bool, Error> {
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
        return Ok(!skip_worktree);
    }
    let hash = String::from_utf8_lossy(&hash).trim().to_owned();
    let (success, tree) = git
        .run_os_bytes(&[
            OsString::from("ls-tree"),
            OsString::from("-z"),
            OsString::from(old),
            OsString::from("--"),
            path.clone(),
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
    let root = required_root(git)?;
    if fs::symlink_metadata(root.join(&path))
        .is_ok_and(|metadata| metadata.file_type().is_symlink())
    {
        let Ok(target) = fs::read_link(root.join(&path)) else {
            return Ok(true);
        };
        #[cfg(unix)]
        let target = target.into_os_string().into_vec();
        #[cfg(not(unix))]
        let target = target.to_string_lossy().as_bytes().to_vec();
        let object = String::from_utf8_lossy(expected);
        let (success, blob) = git
            .run_bytes(&["cat-file", "blob", &object])
            .map_err(Error::Refused)?;
        if !success || blob != target {
            return Ok(true);
        }
        return local_mode_differs(git, &path, header);
    }
    if expected != hash.as_bytes() {
        return Ok(true);
    }
    local_mode_differs(git, &path, header)
}

fn local_mode_differs(
    git: &dyn Git,
    path: &std::ffi::OsStr,
    tree_header: &[u8],
) -> Result<bool, Error> {
    let (success, configured) = git
        .run_bytes(&["config", "--bool", "--get", "core.fileMode"])
        .map_err(Error::Refused)?;
    if success && configured.trim_ascii() == b"false" {
        return Ok(false);
    }
    let root = required_root(git)?;
    let Ok(metadata) = fs::symlink_metadata(root.join(path)) else {
        return Ok(true);
    };
    let tree_mode = tree_header
        .split(|byte| *byte == b' ')
        .next()
        .unwrap_or_default();
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let worktree_mode = if metadata.file_type().is_symlink() {
            b"120000".as_slice()
        } else if metadata.is_file() && metadata.permissions().mode() & 0o111 != 0 {
            b"100755".as_slice()
        } else if metadata.is_file() {
            b"100644".as_slice()
        } else {
            return Ok(true);
        };
        Ok(tree_mode != worktree_mode)
    }
    #[cfg(not(unix))]
    {
        let _ = metadata;
        Ok(false)
    }
}

pub(super) fn command_bytes(git: &dyn Git, args: &[&str]) -> Result<Vec<u8>, Error> {
    match git.run_bytes(args) {
        Ok((true, bytes)) => Ok(bytes),
        Ok((false, _)) => Err(Error::Refused(format!("git {} failed", args.join(" ")))),
        Err(error) => Err(Error::Refused(error)),
    }
}

pub(super) fn invalid_path(path: &[u8]) -> bool {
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
        let entry = entry.strip_suffix(b"/").unwrap_or(entry);
        path == entry
            || path
                .strip_prefix(entry)
                .is_some_and(|tail| tail.starts_with(b"/"))
            || entry
                .strip_prefix(path)
                .is_some_and(|tail| tail.starts_with(b"/"))
    })
}

#[cfg(unix)]
pub(super) fn path_from_bytes(bytes: &[u8]) -> PathBuf {
    use std::os::unix::ffi::OsStrExt;
    PathBuf::from(std::ffi::OsStr::from_bytes(bytes))
}

#[cfg(not(unix))]
pub(super) fn path_from_bytes(bytes: &[u8]) -> PathBuf {
    PathBuf::from(String::from_utf8_lossy(bytes).into_owned())
}
