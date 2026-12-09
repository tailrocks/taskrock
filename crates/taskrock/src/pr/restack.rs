//! `taskrock pr restack`: verify a rebased stack before pushing it.

use crate::{
    error::Error,
    gh::Gh,
    link::PullLink,
    pr::snapshot::{self, PullState},
};

mod collision;
mod command;
mod config_guard;
mod git;
mod network_config;
mod paths;
mod program_path;
mod rebase;
mod sealed;
mod submodule_ranges;
mod symlink_ranges;
use collision::{refuse_changed_submodule_edits, refuse_ignored_collisions};
pub use command::RealGit;
pub use git::{Git, Output, ProgramValue};
use git::{HardenedGit, RootGit};
use paths::changed_paths;
pub use sealed::Sealed;

/// Rebase, verify with range-diff, and push the pull request branch.
///
/// # Errors
///
/// Returns an error when pull request metadata cannot be read, Git fails, or
/// the rebase changes a commit.
pub fn run(
    gh: &dyn Gh,
    link: &PullLink,
    onto_from: Option<&str>,
    git: &dyn Git,
) -> Result<u8, Error> {
    let hardened_git = HardenedGit { git };
    let git = &hardened_git;
    let parent = onto_from.ok_or_else(|| Error::Refused("pass --onto-from <sha>".to_owned()))?;
    let pull = snapshot::pull(gh, link)?;
    if pull.state != PullState::Open {
        return Err(Error::Refused(
            "the pull request must be open; it is closed or merged".to_owned(),
        ));
    }
    if pull.cross_repository {
        return Err(Error::Refused(
            "fork pull requests are not supported; restack from the head repository".to_owned(),
        ));
    }
    config_guard::refuse_repository_programs(git)?;
    let clean = git.run(&["status", "--porcelain", "--ignore-submodules=none"]);
    if !matches!(clean, Ok(Output { success: true, ref text }) if text.is_empty()) {
        return Err(Error::Refused("working tree must be clean".to_owned()));
    }
    let branch = required(git, &["branch", "--show-current"])?;
    let old = required(git, &["rev-parse", "HEAD"])?;
    if pull.base_ref != pull.default_branch || pull.head_ref != branch || pull.head_sha != old {
        return Err(Error::Refused(
            "the checked out branch must be the open pull request on its default base".to_owned(),
        ));
    }
    let root = paths::required_root(git)?;
    let root_git = RootGit { git, root };
    paths::refuse_hidden_tracked_edits(&root_git, parent, &old)?;
    preflight(&root_git, link, parent, &old)?;
    let default = format!("refs/remotes/origin/{}", pull.default_branch);
    let branch_ref = format!("+refs/heads/{}:{default}", pull.default_branch);
    let fetched = root_git.network(&rebase::fetch_args(&branch_ref));
    network_outcome(fetched, "fetch of default branch failed")?;
    let changed = changed_paths(&root_git, parent, &old, &default)?;
    symlink_ranges::refuse_symlink_ancestors(&root_git, parent, &old, &default)?;
    refuse_ignored_collisions(&root_git, &root_git.root, &changed)?;
    refuse_changed_submodule_edits(&root_git, parent, &old, &default, &changed)?;
    let identity = rebase::identity(&root_git);
    let rebased = rebase::run(&root_git, &default, parent, &identity);
    if !successful(&rebased) {
        return Err(match rebase::abort(&root_git) {
            Ok(out) if out.success => Error::Refused("rebase failed; branch restored".to_owned()),
            _ => Error::Refused("rebase failed; abort failed; inspect git status".to_owned()),
        });
    }
    match verify_and_push(&root_git, parent, &default, &old, &branch) {
        Ok(code) => Ok(code),
        Err(error) => {
            if restore_if_clean(&root_git, &old) {
                Err(Error::Refused(format!("{error}; branch restored")))
            } else {
                Err(Error::Refused(format!(
                    "{error}; branch was NOT restored to {old}; rollback failed; inspect git status"
                )))
            }
        }
    }
}

fn verify_and_push(
    git: &RootGit<'_>,
    parent: &str,
    default: &str,
    old: &str,
    branch: &str,
) -> Result<u8, Error> {
    let new = required(git, &["rev-parse", "HEAD"])?;
    let range = git.run(&[
        "range-diff",
        "--no-color",
        &format!("{parent}..{old}"),
        &format!("{default}..{new}"),
    ]);
    if !range.is_ok_and(|out| equal_pairs(&out)) {
        return Err(Error::Refused(
            "range-diff found changed commits".to_owned(),
        ));
    }
    if !same_commit_patches(git, parent, old, default, &new) {
        return Err(Error::Refused("commit patches changed".to_owned()));
    }
    let lease = format!("--force-with-lease=refs/heads/{branch}:{old}");
    let refspec = format!("HEAD:refs/heads/{branch}");
    let pushed = git.network(&rebase::push_args(&lease, &refspec));
    network_outcome(pushed, "push failed")?;
    println!("{new}");
    Ok(0)
}

/// Refuse before any mutation when `origin` is not the pull request's repository, or when
/// the range holds a merge commit, whose changes `rebase` and `range-diff` would skip.
fn preflight(git: &dyn Git, link: &PullLink, parent: &str, old: &str) -> Result<(), Error> {
    let url = required(git, &["remote", "get-url", "origin"])?;
    let push_urls = required(git, &["remote", "get-url", "--push", "--all", "origin"])?;
    if !repository_url(&url, link)
        || push_urls
            .lines()
            .any(|push_url| !repository_url(push_url, link))
    {
        return Err(Error::Refused(format!(
            "origin and every push URL must be {}/{}; they are {url} and {push_urls}",
            link.owner, link.repo
        )));
    }
    let merges = git.run(&["rev-list", "--merges", &format!("{parent}..{old}")]);
    if !matches!(merges, Ok(Output { success: true, ref text }) if text.is_empty()) {
        return Err(Error::Refused(
            "the range holds a merge commit; restack it by hand".to_owned(),
        ));
    }
    Ok(())
}

fn repository_url(url: &str, link: &PullLink) -> bool {
    let url = url
        .trim_end_matches('/')
        .trim_end_matches(".git")
        .to_ascii_lowercase();
    let wanted = format!("{}/{}", link.owner, link.repo).to_ascii_lowercase();
    [
        format!("https://github.com/{wanted}"),
        format!("git@github.com:{wanted}"),
        format!("ssh://git@github.com/{wanted}"),
    ]
    .iter()
    .any(|form| form == &url)
}

fn same_commit_patches(git: &dyn Git, parent: &str, old: &str, default: &str, new: &str) -> bool {
    let old_range = format!("{parent}..{old}");
    let new_range = format!("{default}..{new}");
    let (Ok(old_commits), Ok(new_commits)) = (
        output(git, &["rev-list", "--reverse", &old_range]),
        output(git, &["rev-list", "--reverse", &new_range]),
    ) else {
        return false;
    };
    let old_commits: Vec<_> = old_commits.lines().collect();
    let new_commits: Vec<_> = new_commits.lines().collect();
    old_commits.len() == new_commits.len()
        && old_commits.iter().zip(new_commits).all(|(old, new)| {
            let old_patch = patch(git, old);
            let new_patch = patch(git, new);
            matches!((old_patch, new_patch), (Some(a), Some(b)) if a == b)
        })
}

/// The raw change of one commit: for each path, its old and new mode and blob id. Paths
/// are C-quoted (`core.quotePath`, no `-z`), so the text is ASCII and no byte is lost when
/// it is read as UTF-8. Equal raw
/// changes mean byte-identical results, whatever attributes, filters or encodings say. A
/// rebase where the default branch also changed one of these files is therefore refused, and
/// that commit must be restacked by hand.
fn patch(git: &dyn Git, commit: &str) -> Option<String> {
    let result = git
        .run(&[
            "-c",
            "core.quotePath=true",
            "diff-tree",
            "--no-commit-id",
            "-r",
            "--raw",
            "--no-abbrev",
            "--no-renames",
            "--ignore-submodules=none",
            commit,
        ])
        .ok()?;
    result.success.then_some(result.text)
}

fn equal_pairs(output: &Output) -> bool {
    let lines: Vec<_> = output.text.lines().collect();
    output.success
        && !lines.is_empty()
        && lines.iter().all(|line| {
            let columns: Vec<_> = line.split_whitespace().collect();
            columns.len() >= 5
                && columns[0].ends_with(':')
                && columns[0][..columns[0].len() - 1].parse::<u32>().is_ok()
                && columns[2] == "="
                && columns[3].ends_with(':')
                && columns[3][..columns[3].len() - 1].parse::<u32>().is_ok()
        })
}

/// A refused or failed network command: the refusal text, or `failed` when Git exited non-zero.
fn network_outcome(result: Result<Output, String>, failed: &str) -> Result<(), Error> {
    match result {
        Ok(Output { success: true, .. }) => Ok(()),
        Ok(_) => Err(Error::Refused(failed.to_owned())),
        Err(refusal) => Err(Error::Refused(refusal)),
    }
}

fn successful(result: &Result<Output, String>) -> bool {
    matches!(result, Ok(Output { success: true, .. }))
}

fn required(git: &dyn Git, args: &[&str]) -> Result<String, Error> {
    match git.run(args) {
        Ok(output) if output.success && !output.text.trim().is_empty() => {
            Ok(output.text.trim().to_owned())
        }
        Ok(_) => Err(Error::Refused(format!("git {} failed", args.join(" ")))),
        Err(error) => Err(Error::Refused(error)),
    }
}

fn output(git: &dyn Git, args: &[&str]) -> Result<String, Error> {
    match git.run(args) {
        Ok(result) if result.success => Ok(result.text),
        Ok(_) => Err(Error::Refused(format!("git {} failed", args.join(" ")))),
        Err(error) => Err(Error::Refused(error)),
    }
}

fn restore_if_clean(git: &dyn Git, old: &str) -> bool {
    // Ignored files such as build output are kept: the reset is refused only when one of
    // them sits on a path that differs between the rebased head and the old head.
    let clean = matches!(git.run(&["status", "--porcelain", "--ignore-submodules=none"]), Ok(Output { success: true, ref text }) if text.is_empty());
    // `reset --hard` writes only the paths that differ between the two heads.
    let endpoint = paths::command_bytes(
        git,
        &[
            "diff",
            "--ignore-submodules=none",
            "-z",
            "--name-only",
            "HEAD",
            old,
        ],
    );
    if !clean
        || endpoint
            .and_then(|paths| {
                let root = paths::required_root(git)?;
                refuse_ignored_collisions(git, &root, &paths)
            })
            .is_err()
    {
        return false;
    }
    matches!(git.run(&rebase::reset_args(old)), Ok(out) if out.success)
}

#[cfg(test)]
mod tests;
