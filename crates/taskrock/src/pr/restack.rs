//! `taskrock pr restack`: verify a rebased stack before pushing it.

use std::{path::Path, process::Command};

use crate::{
    error::Error,
    gh::Gh,
    link::PullLink,
    pr::snapshot::{self, PullState},
};

#[derive(Debug, PartialEq, Eq)]
pub struct Output {
    pub success: bool,
    pub text: String,
}

pub trait Git {
    /// Run one Git command and capture its status and standard output.
    ///
    /// # Errors
    ///
    /// Returns an error when the process cannot be started.
    fn run(&self, args: &[&str]) -> Result<Output, String>;
}

#[derive(Debug)]
pub struct RealGit;

struct RootGit<'a> {
    git: &'a dyn Git,
    root: String,
}

impl Git for RootGit<'_> {
    fn run(&self, args: &[&str]) -> Result<Output, String> {
        let mut rooted = vec!["-C", self.root.as_str()];
        rooted.extend_from_slice(args);
        self.git.run(&rooted)
    }
}

impl Git for RealGit {
    fn run(&self, args: &[&str]) -> Result<Output, String> {
        let result = Command::new("git")
            .args(args)
            .output()
            .map_err(|e| e.to_string())?;
        Ok(Output {
            success: result.status.success(),
            // Raw output: `-z` lists keep leading and trailing spaces of paths.
            text: String::from_utf8_lossy(&result.stdout).into_owned(),
        })
    }
}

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
    let clean = git.run(&["status", "--porcelain"]);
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
    let root = required(git, &["rev-parse", "--show-toplevel"])?;
    let root_git = RootGit { git, root };
    preflight(&root_git, link, parent, &old)?;
    let default = format!("refs/remotes/origin/{}", pull.default_branch);
    let branch_ref = format!("+refs/heads/{}:{default}", pull.default_branch);
    let fetched = root_git.run(&["fetch", "origin", &branch_ref]);
    if !successful(&fetched) {
        return Err(Error::Refused("fetch of default branch failed".to_owned()));
    }
    refuse_ignored_collisions(
        &root_git,
        Path::new(&root_git.root),
        &changed_paths(&root_git, parent, &old, &default)?,
    )?;
    let rebased = root_git.run(&["rebase", "--no-update-refs", "--onto", &default, parent]);
    if !successful(&rebased) {
        return Err(match root_git.run(&["rebase", "--abort"]) {
            Ok(out) if out.success => Error::Refused("rebase failed; branch restored".to_owned()),
            _ => Error::Refused("rebase failed; abort failed; inspect git status".to_owned()),
        });
    }
    verify_and_push(&root_git, parent, &default, &old, &branch)
}

fn verify_and_push(
    git: &dyn Git,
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
        let restored = restore_if_clean(git, old);
        return Err(Error::Refused(if restored {
            "range-diff found changed commits; branch restored".to_owned()
        } else {
            format!("range-diff found changed commits; branch was NOT restored to {old}")
        }));
    }
    if !same_commit_patches(git, parent, old, default, &new) {
        let restored = restore_if_clean(git, old);
        return Err(Error::Refused(if restored {
            "commit patches changed; branch restored".to_owned()
        } else {
            format!("commit patches changed; branch was NOT restored to {old}")
        }));
    }
    let lease = format!("--force-with-lease=refs/heads/{branch}:{old}");
    let refspec = format!("HEAD:refs/heads/{branch}");
    let pushed = git.run(&["push", &lease, "origin", &refspec]);
    if !successful(&pushed) {
        let restored = restore_if_clean(git, old);
        return Err(Error::Refused(if restored {
            "push failed; branch restored".to_owned()
        } else {
            format!("push failed; branch was NOT restored to {old}")
        }));
    }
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

/// Refuse when an ignored file or folder sits on, under or above one of the NUL-separated
/// `changed` paths, so neither a rebase nor a reset can overwrite or remove it.
fn refuse_ignored_collisions(git: &dyn Git, root: &Path, changed: &str) -> Result<(), Error> {
    let ignored = output(
        git,
        &[
            "ls-files",
            "-z",
            "--others",
            "--ignored",
            "--exclude-standard",
            "--directory",
        ],
    )?;
    let entries: Vec<_> = ignored
        .split('\0')
        .filter(|entry| !entry.is_empty())
        .collect();
    let tracked = output(git, &["ls-files", "-z"])?;
    let tracked: Vec<_> = tracked
        .split('\0')
        .filter(|path| !path.is_empty())
        .collect();
    let paths: Vec<_> = changed
        .split('\0')
        .filter(|path| !path.is_empty())
        .collect();
    if paths.iter().any(|path| {
        entries.iter().any(|entry| {
            *path == *entry
                || *path == entry.trim_end_matches('/')
                || (entry.ends_with('/') && path.starts_with(*entry))
                || path
                    .strip_prefix(entry)
                    .is_some_and(|rest| rest.starts_with('/'))
        }) || {
            let prefixes = path_prefixes(path);
            prefixes.iter().enumerate().any(|(index, prefix)| {
                let tracked_directory = index + 1 < prefixes.len()
                    && tracked.iter().any(|tracked_path| {
                        tracked_path
                            .strip_prefix(prefix)
                            .is_some_and(|rest| rest.starts_with('/'))
                    });
                std::fs::symlink_metadata(root.join(prefix)).is_ok()
                    && !tracked.contains(prefix)
                    && !tracked_directory
            })
        }
    }) {
        return Err(Error::Refused(
            "ignored files collide with paths changed by the target branch".to_owned(),
        ));
    }
    Ok(())
}

fn path_prefixes(path: &str) -> Vec<&str> {
    let mut prefixes = Vec::new();
    let mut end = 0;
    for (index, character) in path.char_indices() {
        if character == '/' {
            prefixes.push(&path[..index]);
            end = index + 1;
        }
    }
    if end < path.len() {
        prefixes.push(path);
    }
    prefixes
}

fn changed_paths(git: &dyn Git, parent: &str, old: &str, other: &str) -> Result<String, Error> {
    let endpoint = output(git, &["diff", "-z", "--name-only", old, other])?;
    let range = format!("{parent}..{old}");
    let commits = output(
        git,
        &[
            "log",
            "-z",
            "--name-only",
            "--format=",
            "--no-renames",
            &range,
        ],
    )?;
    Ok(format!("{endpoint}{commits}"))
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
    let clean = matches!(git.run(&["status", "--porcelain"]), Ok(Output { success: true, ref text }) if text.is_empty());
    // `reset --hard` writes only the paths that differ between the two heads.
    let endpoint = output(git, &["diff", "-z", "--name-only", "HEAD", old]);
    if !clean
        || endpoint
            .and_then(|paths| {
                let root = required(git, &["rev-parse", "--show-toplevel"])?;
                refuse_ignored_collisions(git, Path::new(&root), &paths)
            })
            .is_err()
    {
        return false;
    }
    matches!(git.run(&["reset", "--hard", old]), Ok(out) if out.success)
}

#[cfg(test)]
mod tests;
