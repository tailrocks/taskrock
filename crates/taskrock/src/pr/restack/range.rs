//! What Git can say about `--onto-from`. Restack replays `parent..head` and drops every commit up
//! to `parent`, so `parent` must be a commit of the pull request whose changes the default branch
//! already has. Whether those commits landed at all is for `landed`.

use crate::error::Error;

use super::{EOO, Git, Output, Place, required};

/// Refuse a `parent` that restack cannot replay `old` from.
///
/// # Errors
///
/// Returns the refusal text when `parent` is not an ancestor of `old` or when `parent..old`
/// holds a merge commit.
pub(super) fn check_replay(git: &dyn Git, parent: &str, old: &str) -> Result<(), Error> {
    if !is_ancestor(git, parent, old) {
        return Err(Error::Refused(format!(
            "--onto-from {parent} is not an ancestor of the pull request head {old}"
        )));
    }
    let merges = git.run(
        Place::Private,
        &["rev-list", "--merges", EOO, &format!("{parent}..{old}")],
    );
    if !matches!(merges, Ok(Output { success: true, ref text }) if text.is_empty()) {
        return Err(Error::Refused(
            "the range holds a merge commit; restack it by hand".to_owned(),
        ));
    }
    Ok(())
}

/// Whether Git proves `ancestor` is an ancestor of `of`.
pub(super) fn is_ancestor(git: &dyn Git, ancestor: &str, of: &str) -> bool {
    let answer = git.run(
        Place::Private,
        &["merge-base", "--is-ancestor", EOO, ancestor, of],
    );
    matches!(answer, Ok(Output { success: true, .. }))
}

/// `--onto-from` must name a commit, never a tag, tree or blob that a later command would peel
/// or misread. An object Git cannot find is left to the later checks.
pub(super) fn check_commit(git: &dyn Git, parent: &str) -> Result<(), Error> {
    let kind = git.run(Place::Private, &["cat-file", "-t", EOO, parent]);
    match kind.map_err(Error::Refused)? {
        Output {
            success: true,
            text,
        } if text.trim() != "commit" => Err(Error::Refused(format!(
            "--onto-from {parent} names a {}, not a commit",
            text.trim()
        ))),
        _ => Ok(()),
    }
}

/// Refuse unless dropping the commits up to `parent` loses nothing: merging `parent` into
/// `default` is clean and leaves the files of `default` as they are. A squash merge of the
/// parent passes. A commit that only the pull request has, and a parent that the default branch
/// changed again or reverted, are refused. `default` starts with `refs/` and `parent` is a full
/// hex id, so `merge-tree` needs no `--end-of-options`.
pub(super) fn check_dropped(git: &dyn Git, default: &str, parent: &str) -> Result<(), Error> {
    let revision = format!("{default}^{{tree}}");
    let tree = required(git, &["rev-parse", "--verify", EOO, &revision])?;
    let merged = git.run(
        Place::Private,
        &["merge-tree", "--write-tree", default, parent],
    );
    match merged {
        Ok(Output {
            success: true,
            text,
        }) if text.lines().next() == Some(tree.as_str()) => Ok(()),
        _ => Err(Error::Refused(format!(
            "--onto-from {parent} is not in the default branch: merging it there conflicts or \
             changes files, so dropping the commits up to it would lose changes. Nothing was \
             pushed; pass the old parent head, or restack by hand"
        ))),
    }
}
