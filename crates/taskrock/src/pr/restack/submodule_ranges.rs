use crate::error::Error;

use super::{Git, paths::command_bytes};

pub(super) fn refuse_type_changes(
    git: &dyn Git,
    parent: &str,
    old: &str,
    new: &str,
    path: &[u8],
) -> Result<(), Error> {
    for tip in [old, new] {
        let range = format!("{parent}..{tip}");
        let commits = command_bytes(git, &["rev-list", &range])?;
        for commit in commits
            .split(|byte| *byte == b'\n')
            .filter(|commit| !commit.is_empty())
        {
            let commit = String::from_utf8_lossy(commit);
            let raw = command_bytes(
                git,
                &[
                    "diff-tree",
                    "--no-commit-id",
                    "-r",
                    "--no-renames",
                    "--raw",
                    "-z",
                    &commit,
                ],
            )?;
            if raw_has_non_gitlink_change(&raw, path) {
                return Err(Error::Refused(format!(
                    "submodule {} changes to a non-gitlink path in the replay range",
                    String::from_utf8_lossy(path),
                )));
            }
        }
    }
    Ok(())
}

fn raw_has_non_gitlink_change(raw: &[u8], path: &[u8]) -> bool {
    raw.split(|byte| *byte == 0)
        .filter(|entry| !entry.is_empty())
        .collect::<Vec<_>>()
        .chunks(2)
        .any(|record| {
            record.len() == 2 && record[1] == path && raw_modes_are_not_gitlinks(record[0])
        })
}

fn raw_modes_are_not_gitlinks(entry: &[u8]) -> bool {
    let Some(header) = entry.strip_prefix(b":") else {
        return false;
    };
    let Some(separator) = header.iter().position(|byte| *byte == b' ') else {
        return false;
    };
    let mut modes = header[..separator].split(|byte| *byte == b' ');
    modes.next().is_some_and(|mode| mode != b"160000")
        || modes.next().is_some_and(|mode| mode != b"160000")
}
