use crate::error::Error;

use super::{Git, paths::command_bytes, submodule_ranges::raw_modes};

pub(super) fn refuse_symlink_ancestors(
    git: &dyn Git,
    parent: &str,
    replayed: &str,
    default: &str,
) -> Result<(), Error> {
    let touched = command_bytes(
        git,
        &[
            "log",
            "-z",
            "--name-only",
            "--format=",
            "--no-renames",
            &format!("{parent}..{replayed}"),
        ],
    )?;
    let touched = nul_entries(&touched);
    for tip in [replayed, default] {
        let commits = command_bytes(git, &["rev-list", &format!("{parent}..{tip}")])?;
        for commit in commits
            .split(|byte| *byte == b'\n')
            .filter(|part| !part.is_empty())
        {
            let commit = String::from_utf8_lossy(commit);
            let raw = command_bytes(
                git,
                &[
                    "diff-tree",
                    "--no-commit-id",
                    "-r",
                    "-m",
                    "--no-renames",
                    "--raw",
                    "-z",
                    &commit,
                ],
            )?;
            refuse_raw_symlink_ancestors(&raw, &touched)?;
        }
    }
    Ok(())
}

pub(super) fn refuse_raw_symlink_ancestors(raw: &[u8], touched: &[&[u8]]) -> Result<(), Error> {
    let entries: Vec<_> = raw
        .split(|byte| *byte == 0)
        .filter(|entry| !entry.is_empty())
        .collect();
    if entries.len() % 2 != 0 {
        return Err(Error::Refused("malformed raw diff record".to_owned()));
    }
    for record in entries.chunks(2) {
        let Some((old, new)) = raw_modes(record[0]) else {
            return Err(Error::Refused("malformed raw diff record".to_owned()));
        };
        if (old == b"120000" || new == b"120000")
            && touched
                .iter()
                .any(|path| is_same_or_ancestor(record[1], path))
        {
            return Err(Error::Refused(format!(
                "symlink path overlaps a replayed path: {}",
                String::from_utf8_lossy(record[1]),
            )));
        }
    }
    Ok(())
}

fn nul_entries(bytes: &[u8]) -> Vec<&[u8]> {
    bytes
        .split(|byte| *byte == 0)
        .filter(|entry| !entry.is_empty())
        .collect()
}

fn is_same_or_ancestor(ancestor: &[u8], path: &[u8]) -> bool {
    path == ancestor
        || path
            .strip_prefix(ancestor)
            .is_some_and(|suffix| suffix.starts_with(b"/"))
}
