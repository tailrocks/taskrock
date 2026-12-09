//! Repository config that runs a program, or includes a file, that the pull request controls.
//!
//! The repository's config files are the operator's, so a program-bearing setting is checked
//! like one of the global config: every word of it must resolve outside the work tree. The
//! check covers the superproject and every initialized submodule, because `git status` reads
//! the config of each.

use std::{
    ffi::OsString,
    path::{Path, PathBuf},
};

use crate::error::Error;

use super::{
    Git, ProgramValue,
    paths::path_from_bytes,
    program_path::{canonical, is_inside},
};

/// How deep nested submodules are followed before the restack refuses.
const MAX_DEPTH: usize = 8;

/// One setting of a Git config listing: where it was read, its name and its value.
pub(super) struct Setting {
    pub(super) origin: String,
    /// Lowercased by Git, except for the middle (subsection) part.
    pub(super) key: String,
    pub(super) value: String,
}

/// Parse `git config --show-origin --null --list` output.
pub(super) fn parse_listing(bytes: &[u8]) -> Vec<Setting> {
    let mut parts = bytes.split(|byte| *byte == 0);
    let mut settings = Vec::new();
    while let (Some(origin), Some(entry)) = (parts.next(), parts.next()) {
        let entry = String::from_utf8_lossy(entry);
        let (key, value) = entry.split_once('\n').unwrap_or((&entry, ""));
        settings.push(Setting {
            origin: String::from_utf8_lossy(origin).into_owned(),
            key: key.to_owned(),
            value: value.to_owned(),
        });
    }
    settings
}

/// How the value of `key` runs, when it runs a program or names a file Git runs one from.
/// `key` is the lowercased name Git prints. A key that holds data has no such value.
fn program_value(key: &str, value: &str) -> Option<ProgramValue> {
    let first = key.split('.').next().unwrap_or_default();
    let last = key.rsplit('.').next().unwrap_or_default();
    let boolean = matches!(
        value.to_ascii_lowercase().as_str(),
        "true" | "false" | "yes" | "no" | "on" | "off" | "0" | "1"
    );
    if value.is_empty() {
        return None;
    }
    match (first, last) {
        ("credential", "helper") => Some(ProgramValue::Credential),
        ("core", "hookspath") => Some(ProgramValue::Path),
        ("core", "fsmonitor" | "pager") | ("pager", _) if boolean => None,
        (
            "core",
            "sshcommand"
            | "askpass"
            | "editor"
            | "pager"
            | "alternaterefscommand"
            | "gitproxy"
            | "fsmonitor",
        )
        | ("filter", "clean" | "smudge" | "process")
        | ("diff", "command" | "textconv" | "external")
        | ("merge", "driver")
        | ("gpg", "program")
        | ("sequence", "editor")
        | ("uploadpack", "packobjectshook")
        | ("mergetool" | "difftool", "cmd" | "path")
        | ("pager", _) => Some(ProgramValue::Command),
        _ => None,
    }
}

/// Whether `key` includes another config file.
fn is_include(key: &str) -> bool {
    (key.starts_with("include.") || key.starts_with("includeif."))
        && key.rsplit('.').next() == Some("path")
}

/// A path inside the tree that is not under a `.git` directory, which Git never tracks.
fn tracked_path(path: &Path, root: &Path) -> bool {
    is_inside(path, root)
        && !canonical(path)
            .components()
            .any(|part| part.as_os_str() == ".git")
}

/// Refuse before any other Git command when a repository config names a program, or includes a
/// file, that resolves into the work tree, so that the pull request cannot reach one through a
/// checked-out file. Every initialized submodule is checked too.
///
/// `git` must read no global or system config (the content builder of `RealGit`), so every
/// `file:` setting listed here is repository-local or included from it.
pub(super) fn refuse_repository_programs(git: &dyn Git) -> Result<(), Error> {
    check_repository(git, Path::new(""), 0)
}

fn check_repository(git: &dyn Git, dir: &Path, depth: usize) -> Result<(), Error> {
    if depth > MAX_DEPTH {
        return Err(Error::Refused(
            "submodules are nested too deep to check".to_owned(),
        ));
    }
    let name = if dir.as_os_str().is_empty() {
        "the repository".to_owned()
    } else {
        format!("submodule {}", dir.display())
    };
    let base = git.work_tree().map(|root| root.join(dir));
    let (success, listing) = git
        .run_os_bytes(&command(
            dir,
            &["config", "--show-origin", "--null", "--list"],
        ))
        .map_err(Error::Refused)?;
    if !success {
        return Err(Error::Refused(format!("cannot read the config of {name}")));
    }
    for setting in parse_listing(&listing)
        .into_iter()
        .filter(|setting| setting.origin.starts_with("file:"))
    {
        check_setting(git, &setting, base.as_deref()).map_err(|why| {
            Error::Refused(format!(
                "{name} sets {} ({}): {why}",
                setting.key, setting.origin
            ))
        })?;
    }
    let Some(root) = git.work_tree() else {
        return Ok(());
    };
    for link in gitlinks(git, dir, &name)? {
        let child = dir.join(link);
        if root.join(&child).join(".git").exists() {
            check_repository(git, &child, depth + 1)?;
        }
    }
    Ok(())
}

fn command(dir: &Path, args: &[&str]) -> Vec<OsString> {
    let mut all: Vec<OsString> = Vec::new();
    if !dir.as_os_str().is_empty() {
        all.extend([OsString::from("-C"), dir.into()]);
    }
    all.extend(args.iter().map(OsString::from));
    all
}

/// The submodule paths, relative to `dir`, that the index holds as gitlinks.
fn gitlinks(git: &dyn Git, dir: &Path, name: &str) -> Result<Vec<PathBuf>, Error> {
    let (success, listing) = git
        .run_os_bytes(&command(dir, &["ls-files", "--stage", "-z"]))
        .map_err(Error::Refused)?;
    if !success {
        return Err(Error::Refused(format!("cannot list the index of {name}")));
    }
    Ok(listing
        .split(|byte| *byte == 0)
        .filter_map(|entry| {
            let split = entry.iter().position(|byte| *byte == b'\t')?;
            entry[..split]
                .starts_with(b"160000 ")
                .then(|| path_from_bytes(&entry[split + 1..]))
        })
        .collect())
}

fn check_setting(git: &dyn Git, setting: &Setting, base: Option<&Path>) -> Result<(), String> {
    let file = setting.origin.strip_prefix("file:").map(Path::new);
    if let (Some(root), Some(base), Some(file)) = (git.work_tree(), base, file) {
        let file = base.join(file);
        if tracked_path(&file, &root) {
            return Err(format!(
                "it is read from {}, inside the work tree",
                file.display()
            ));
        }
        if is_include(&setting.key) {
            let target = file.parent().unwrap_or(base).join(&setting.value);
            if setting.value.starts_with('~') || tracked_path(&target, &root) {
                return Err(format!(
                    "it includes {}, inside the work tree",
                    target.display()
                ));
            }
        }
    }
    match program_value(&setting.key, &setting.value) {
        Some(how) => git.check_program(&setting.value, how),
        None if is_include(&setting.key) && git.work_tree().is_none() => {
            Err("it includes a file".to_owned())
        }
        None => Ok(()),
    }
}
