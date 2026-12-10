//! Which trees are the pull request's own, asked of Git instead of guessed from a layout.
//!
//! A tree is the pull request's own when it holds this repository's content. Two layouts hide
//! that from the file system alone, and both are judged after `git` is pinned, with a minimal
//! environment (`PATH` only, no global or system config), so no operator value is used before
//! it is checked:
//!
//! - A common directory that is not named `.git` does not say where the main work tree is, and
//!   `git worktree list` prints the Git directory in its place. Run from a linked work tree of
//!   such a repository, restack cannot tell what the main tree holds, so it refuses
//!   ([`check_main_tree`]); a bare repository is the one case where there is no main tree. A
//!   `git` that sits in a work tree of that repository is never asked: it is refused unrun.
//! - A repository around the operator's directory is unrelated only when none of its remote
//!   URLs, normalised ([`key`]), names a remote of the pull request's repository, and none is a
//!   local path into its roots ([`unrelated`]). When a remote cannot be read it is not proven.

use std::path::{Path, PathBuf};

use super::{
    program_path::inside_any,
    sealed::Sealed,
    untrusted::{Repo, may_be_tree_of},
};

/// Refuse a linked work tree whose main work tree no Git command names.
///
/// # Errors
///
/// Returns the refusal text when `repo` is a linked work tree of a common directory that is not
/// named `.git`, and the pinned `git` is in a work tree of it, or `git worktree list` does not
/// show it as bare (or cannot be run).
pub(super) fn check_main_tree(sealed: &Sealed, repo: &Repo) -> Result<(), String> {
    let linked = repo.git_dir != repo.common;
    if !linked || repo.common.file_name().is_some_and(|name| name == ".git") {
        return Ok(());
    }
    let planted = sealed
        .git_file()
        .ancestors()
        .any(|dir| may_be_tree_of(dir, &repo.common));
    let bare = !planted
        && sealed
            .probe(&repo.git_dir, &["worktree", "list", "--porcelain", "-z"])
            .is_ok_and(|(code, out)| {
                code == Some(0)
                    && out
                        .split(|&byte| byte == 0)
                        .take_while(|field| !field.is_empty())
                        .any(|field| field == b"bare")
            });
    if bare {
        return Ok(());
    }
    Err(format!(
        "the main work tree of {} cannot be found, so restack cannot tell what it holds; run \
         restack from the main work tree, or use a bare repository",
        repo.common.display()
    ))
}

/// The Git directories of the repositories around the operator's directory that are proven
/// unrelated to the pull request's repository `repo`; `own` are the roots that are its own.
pub(super) fn unrelated(sealed: &Sealed, repo: &Repo, own: &[PathBuf]) -> Vec<PathBuf> {
    let Some(mine) = remotes(sealed, &repo.git_dir) else {
        return Vec::new();
    };
    let keys: Vec<String> = mine.iter().map(|url| key(url)).collect();
    let names_mine = |url: &String| {
        keys.contains(&key(url)) || (url.starts_with('/') && inside_any(Path::new(url), own))
    };
    sealed
        .around_repos()
        .into_iter()
        .filter(|other| {
            remotes(sealed, &other.git_dir).is_some_and(|urls| !urls.iter().any(names_mine))
        })
        .map(|other| other.git_dir)
        .collect()
}

/// Every `remote.*.url` and `remote.*.pushurl` of the repository at `git_dir`, `None` when they
/// cannot be read.
fn remotes(sealed: &Sealed, git_dir: &Path) -> Option<Vec<String>> {
    let args = ["config", "-z", "--get-regexp", r"^remote\..*\.(push)?url$"];
    let (code, out) = sealed.probe(git_dir, &args).ok()?;
    match code {
        Some(0) => Some(
            out.split(|&byte| byte == 0)
                .filter_map(|record| {
                    let text = String::from_utf8_lossy(record);
                    text.split_once('\n').map(|(_, url)| url.to_owned())
                })
                .collect(),
        ),
        Some(1) if out.is_empty() => Some(Vec::new()),
        _ => None,
    }
}

/// A remote URL reduced to what names the repository: no scheme, user or `.git`, `host:path`
/// written `host/path`, lower case.
pub(super) fn key(url: &str) -> String {
    let url = url.trim();
    let mut rest = url
        .split_once("://")
        .map_or(url, |(_, rest)| rest)
        .to_owned();
    let scp = !url.contains("://")
        && !url.starts_with(['/', '.', '~'])
        && rest
            .find(':')
            .is_some_and(|colon| rest.find('/').is_none_or(|slash| colon < slash));
    if scp {
        rest = rest.replacen(':', "/", 1);
    }
    if let Some((user, host_path)) = rest.split_once('@')
        && !user.contains('/')
    {
        rest = host_path.to_owned();
    }
    let rest = rest.trim_end_matches('/');
    let rest = rest.strip_suffix(".git").unwrap_or(rest);
    rest.trim_end_matches('/').to_lowercase()
}
