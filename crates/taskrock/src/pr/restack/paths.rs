use std::ffi::OsString;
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
