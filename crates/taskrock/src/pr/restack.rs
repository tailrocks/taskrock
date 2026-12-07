//! `taskrock pr restack`: verify a rebased stack before pushing it.

use std::process::Command;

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

impl Git for RealGit {
    fn run(&self, args: &[&str]) -> Result<Output, String> {
        let result = Command::new("git")
            .args(args)
            .output()
            .map_err(|e| e.to_string())?;
        Ok(Output {
            success: result.status.success(),
            text: String::from_utf8_lossy(&result.stdout).trim().to_owned(),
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
    preflight(git, link, parent, &old)?;
    let default = format!("origin/{}", pull.default_branch);
    let fetched = git.run(&["fetch", "origin", &pull.default_branch]);
    if !successful(&fetched) {
        return Err(Error::Refused("fetch of default branch failed".to_owned()));
    }
    let rebased = git.run(&["rebase", "--no-update-refs", "--onto", &default, parent]);
    if !successful(&rebased) {
        drop(git.run(&["rebase", "--abort"]));
        return Err(Error::Refused("rebase failed; branch restored".to_owned()));
    }
    verify_and_push(git, parent, &default, &old, &branch)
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
        restore_if_clean(git, old);
        return Err(Error::Refused(
            "range-diff found changed commits; branch restored".to_owned(),
        ));
    }
    let lease = format!("--force-with-lease=refs/heads/{branch}:{old}");
    let refspec = format!("HEAD:refs/heads/{branch}");
    let pushed = git.run(&["push", &lease, "origin", &refspec]);
    if !successful(&pushed) {
        restore_if_clean(git, old);
        return Err(Error::Refused("push failed; branch restored".to_owned()));
    }
    println!("{new}");
    Ok(0)
}

/// Refuse before any mutation when `origin` is not the pull request's repository, or when
/// the range holds a merge commit, whose changes `rebase` and `range-diff` would skip.
fn preflight(git: &dyn Git, link: &PullLink, parent: &str, old: &str) -> Result<(), Error> {
    let url = required(git, &["remote", "get-url", "origin"])?;
    let path = url
        .trim_end_matches('/')
        .trim_end_matches(".git")
        .to_ascii_lowercase();
    let wanted = format!("{}/{}", link.owner, link.repo).to_ascii_lowercase();
    if !(path.ends_with(&format!("/{wanted}")) || path.ends_with(&format!(":{wanted}"))) {
        return Err(Error::Refused(format!(
            "origin must be {}/{}; it is {url}",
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
        Ok(output) if output.success && !output.text.is_empty() => Ok(output.text),
        Ok(_) => Err(Error::Refused(format!("git {} failed", args.join(" ")))),
        Err(error) => Err(Error::Refused(error)),
    }
}

fn restore_if_clean(git: &dyn Git, old: &str) {
    if matches!(git.run(&["status", "--porcelain"]), Ok(Output { success: true, ref text }) if text.is_empty())
    {
        drop(git.run(&["reset", "--hard", old]));
    }
}

#[cfg(test)]
mod tests;
