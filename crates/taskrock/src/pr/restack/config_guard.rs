//! Repository config that runs a program, or includes a file, that the pull request controls.

use crate::error::Error;

use super::Git;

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

/// Keys whose value is a program Git runs, or a file that can add such keys.
/// `key` is the lowercased name Git prints.
pub(super) fn names_a_program(key: &str) -> bool {
    const EXACT: [&str; 6] = [
        "core.sshcommand",
        "core.askpass",
        "core.alternaterefscommand",
        "core.pager",
        "core.editor",
        "core.fsmonitor",
    ];
    const PREFIXES: [&str; 6] = [
        "include.",
        "includeif.",
        "filter.",
        "diff.",
        "gpg.",
        "credential.",
    ];
    EXACT.contains(&key)
        || key == "core.hookspath"
        || PREFIXES.iter().any(|prefix| key.starts_with(prefix))
        || (key.starts_with("merge.") && key.ends_with(".driver"))
}

/// Refuse before any other Git command when the repository's own config (`.git/config` or
/// the worktree config) names a program or includes a file, so that the pull request cannot
/// reach one through a checked-out file.
///
/// `git` must read no global or system config (the content builder of `RealGit`), so every
/// `file:` setting listed here is repository-local or included from it.
pub(super) fn refuse_repository_programs(git: &dyn Git) -> Result<(), Error> {
    let (success, listing) = git
        .run_bytes(&["config", "--local", "--show-origin", "--null", "--list"])
        .map_err(Error::Refused)?;
    if !success {
        return Err(Error::Refused(
            "cannot read the repository config".to_owned(),
        ));
    }
    match parse_listing(&listing)
        .into_iter()
        .find(|setting| setting.origin.starts_with("file:") && names_a_program(&setting.key))
    {
        Some(setting) => Err(Error::Refused(format!(
            "repository config sets {} ({}); restack runs no program it configures",
            setting.key, setting.origin
        ))),
        None => Ok(()),
    }
}
