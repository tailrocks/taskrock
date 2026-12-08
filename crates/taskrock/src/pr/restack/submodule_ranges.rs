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
                    "-m",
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

pub(super) fn raw_modes_are_not_gitlinks(entry: &[u8]) -> bool {
    raw_modes(entry).is_none_or(|(old, new)| old != b"160000" || new != b"160000")
}

pub(super) fn raw_modes(entry: &[u8]) -> Option<(&[u8], &[u8])> {
    let header = entry.strip_prefix(b":")?;
    let fields: Vec<_> = header
        .split(u8::is_ascii_whitespace)
        .filter(|field| !field.is_empty())
        .collect();
    if fields.len() != 5
        || !valid_mode(fields[0])
        || !valid_mode(fields[1])
        || !valid_oid(fields[2])
        || !valid_oid(fields[3])
        || fields[2].len() != fields[3].len()
        || !valid_status(fields[4])
    {
        return None;
    }
    Some((fields[0], fields[1]))
}

fn valid_mode(mode: &[u8]) -> bool {
    mode.len() == 6 && mode.iter().all(|byte| (b'0'..=b'7').contains(byte))
}

fn valid_oid(oid: &[u8]) -> bool {
    matches!(oid.len(), 40 | 64) && oid.iter().all(u8::is_ascii_hexdigit)
}

fn valid_status(status: &[u8]) -> bool {
    let Some(kind) = status.first() else {
        return false;
    };
    if status.len() == 1 {
        return matches!(
            *kind,
            b'A' | b'C' | b'D' | b'M' | b'R' | b'T' | b'U' | b'X' | b'B'
        );
    }
    matches!(*kind, b'C' | b'R') && status.len() == 4 && status[1..].iter().all(u8::is_ascii_digit)
}
