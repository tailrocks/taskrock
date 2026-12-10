//! `taskrock pr restack`: rebase a pull request onto its default branch in a private
//! repository, verify every commit kept its patch, and push it with a lease.
//!
//! The operator's repository is only read: its branch, work tree and index never change.
//!
//! # Threat model
//!
//! Hostile: work-tree content, from the pull request or any checkout. That includes a `.git`
//! file in the tree, a gitlink, a symlink and a config the tree includes. Restack refuses each
//! of these before any program runs (`untrusted::Roots::discover`, `landing::check`,
//! `sealed::Sealed::with_roots`).
//!
//! Trusted: the operator's own `.git` directory, its metadata files and the operator's
//! environment. They are still validated defensively (`landing::check`, `identity::check`,
//! `alternates::Alternates::read`, `untrusted::Roots::discover`), but restack makes no claim
//! against an attacker who can write them: that attacker already controls the repository, and
//! work-tree content alone cannot write `.git/objects/info/alternates`,
//! `.git/worktrees/*/commondir` or `.git/objects`.
//!
//! Two residuals are accepted because both need that write access:
//! - the primary store is wherever `commondir` points: `untrusted::common_dir` follows it and
//!   `landing::check` compares `<common>/objects` with the canonical common directory, not
//!   the common directory with the work trees, so a store inside a work tree is read;
//! - `landing::check` reads the alternates file once and `Sealed` caches the result, while
//!   each later Git spawn reads the file again, so a concurrent rewrite of it is not seen.

use crate::{
    error::Error,
    gh::Gh,
    link::PullLink,
    pr::snapshot::{self, PullSnapshot, PullState},
};

use self::landed::Landed;

mod alternates;
mod command;
mod git;
mod identity;
mod landed;
mod landing;
mod launch;
mod layout;
mod program_path;
mod range;
mod rebase;
mod sealed;
mod untrusted;
pub use command::RealGit;
pub use git::{Git, Output, Place, Query, Remote, Token};
pub use sealed::Sealed;

/// Ends the options of a Git command: every word after it is a revision or a path.
const EOO: &str = "--end-of-options";

/// The first Git release with `GIT_ATTR_SOURCE`, which keeps the pull request's
/// `.gitattributes` out of the rebase.
const MIN_GIT: (u32, u32) = (2, 41);

/// Rebase, verify with range-diff, and push the pull request branch. A head that is already on
/// the default branch is left alone, once `--onto-from` is proven and nothing landed is left in it.
///
/// # Errors
///
/// Returns an error when GitHub cannot be read, `--onto-from` is not proven to be the old
/// parent, Git fails, or the rebase changes a commit.
pub fn run(
    gh: &dyn Gh,
    link: &PullLink,
    onto_from: Option<&str>,
    git: &dyn Git,
) -> Result<u8, Error> {
    let parent = onto_from.ok_or_else(|| Error::Refused("pass --onto-from <sha>".to_owned()))?;
    check_object_id(parent)?;
    let pull = snapshot::pull(gh, link)?;
    check_pull(&pull)?;
    refuse_old_git(git)?;
    let token = gh.run(&["auth", "token", "--hostname", "github.com"], None)?;
    let remote = Remote::new(
        format!("https://github.com/{}/{}.git", link.owner, link.repo),
        Token::parse(&token).map_err(Error::Refused)?,
    );
    let branch = pull.head_ref.as_str();
    let default = format!("refs/remotes/origin/{}", pull.default_branch);
    let fetch = rebase::fetch_args(&remote.url, &pull.default_branch, branch);
    let network = Place::Network(&remote);
    network_outcome(run_owned(git, network, &fetch), "fetch failed")?;
    let old = fetched_head(git, branch, &pull.head_sha)?;
    range::check_commit(git, parent)?;
    // A rerun after the push: the head no longer holds `parent`, which must still be proven.
    let current = range::is_ancestor(git, &default, &old);
    if !current {
        range::check_replay(git, parent, &old)?;
    }
    let landed = Landed {
        gh,
        git,
        link,
        default_branch: &pull.default_branch,
    };
    landed.check_parent(&remote, parent)?;
    if current {
        landed.check_kept(&default, &default, &old)?;
        println!("{old}");
        return Ok(0);
    }
    range::check_dropped(git, &default, parent)?;
    landed.check_kept(&default, parent, &old)?;
    let new = replay(git, &default, parent, &old)?;
    let push = rebase::push_args(&remote.url, branch, &old, &new);
    network_outcome(run_owned(git, network, &push), "push failed")?;
    println!("{new}");
    eprintln!("{}", update_hint(branch, &old, &new));
    Ok(0)
}

/// Restack takes only an open pull request of this repository that targets its default branch.
fn check_pull(pull: &PullSnapshot) -> Result<(), Error> {
    let why = if pull.state != PullState::Open {
        "the pull request must be open; it is closed or merged"
    } else if pull.cross_repository {
        "fork pull requests are not supported; restack from the head repository"
    } else if pull.base_ref != pull.default_branch {
        "the pull request must target the default branch"
    } else {
        return Ok(());
    };
    Err(Error::Refused(why.to_owned()))
}

/// The head the fetch brought, which must be a full object id and the head GitHub reported.
fn fetched_head(git: &dyn Git, branch: &str, reported: &str) -> Result<String, Error> {
    let head = format!("refs/remotes/origin/{branch}^{{commit}}");
    let old = required(git, &["rev-parse", "--verify", "--quiet", EOO, &head])?;
    if check_object_id(&old).is_err() {
        return Err(Error::Refused(format!(
            "Git resolved the pull request head to {old:?}, which is not a full object id"
        )));
    }
    if old != reported {
        return Err(Error::Refused(format!(
            "the pull request head moved from {reported} to {old}; rerun"
        )));
    }
    Ok(old)
}

/// What restack prints once the pushed branch differs from the operator's local one. The command
/// moves only `branch`, and only while it still equals `old`, so unpushed commits and whatever
/// else is checked out stay. The branch name comes from the pull request, so it is single-quoted
/// for a shell.
fn update_hint(branch: &str, old: &str, new: &str) -> String {
    let quote = |text: &str| format!("'{}'", text.replace('\'', "'\\''"));
    let (name, full) = (quote(branch), quote(&format!("refs/heads/{branch}")));
    format!(
        "local branch unchanged; to update it, which does nothing unless it still equals {old}, \
         run: git fetch origin && test \"$(git rev-parse --verify {full})\" = {old} && \
         git switch {name} && git reset --keep {new}"
    )
}

/// Check out `old` in the private repository, rebase it onto `default` and verify that every
/// commit kept its patch. Returns the new head. `old` is the id Git resolved, checked to be a
/// full hex id in `run`: it cannot start with `-`, so `checkout --detach` needs no
/// `--end-of-options` (which Git 2.41 rejects after `--detach`).
fn replay(git: &dyn Git, default: &str, parent: &str, old: &str) -> Result<String, Error> {
    output(git, &["checkout", "-q", "--detach", old])?;
    let rebased = git.run(Place::Private, &rebase::rebase_args(default, parent));
    if !matches!(rebased, Ok(Output { success: true, .. })) {
        return Err(Error::Refused(
            "rebase failed; nothing was pushed".to_owned(),
        ));
    }
    let new = required(git, &["rev-parse", "HEAD"])?;
    let range = git.run(
        Place::Private,
        &[
            "range-diff",
            "--no-color",
            "--no-textconv",
            &format!("{parent}..{old}"),
            &format!("{default}..{new}"),
        ],
    );
    let range = range.ok();
    let refused = |why: &str| {
        let pairs = range.as_ref().map_or_else(String::new, pair_lines);
        Error::Refused(format!("{why}; nothing was pushed{pairs}"))
    };
    if !range.as_ref().is_some_and(equal_pairs) {
        return Err(refused("range-diff found changed commits"));
    }
    if !same_commit_patches(git, parent, old, default, &new) {
        return Err(refused("commit patches changed"));
    }
    Ok(new)
}

/// The pair lines of a `range-diff`, without the indented patch of a changed pair, each on a new
/// line. A subject comes from the pull request, so control characters are replaced.
fn pair_lines(range: &Output) -> String {
    range
        .text
        .lines()
        .filter(|line| !line.starts_with("    "))
        .fold(String::new(), |all, line| {
            all + "\n" + &line.replace(char::is_control, "?")
        })
}

/// Refuse a Git older than [`MIN_GIT`], or one whose version cannot be read.
fn refuse_old_git(git: &dyn Git) -> Result<(), Error> {
    let out = git.query(Query::Version).map_err(Error::Refused)?;
    let version = out.text.split_whitespace().nth(2).unwrap_or_default();
    let mut parts = version.split('.').map(str::parse::<u32>);
    match (out.success, parts.next(), parts.next()) {
        (true, Some(Ok(major)), Some(Ok(minor))) if (major, minor) >= MIN_GIT => Ok(()),
        _ => Err(Error::Refused(format!(
            "restack needs Git {}.{} or newer (for GIT_ATTR_SOURCE); found {:?}",
            MIN_GIT.0,
            MIN_GIT.1,
            out.text.trim()
        ))),
    }
}

/// `--onto-from` must name one object exactly: a full SHA-1 or SHA-256 id in lowercase hex,
/// never an abbreviation, a revision expression or an option.
fn check_object_id(parent: &str) -> Result<(), Error> {
    let hex = |c: char| c.is_ascii_digit() || ('a'..='f').contains(&c);
    if matches!(parent.len(), 40 | 64) && parent.chars().all(hex) {
        return Ok(());
    }
    let hint = if parent.chars().any(|c| c.is_ascii_uppercase()) {
        "; write it in lowercase"
    } else {
        ""
    };
    Err(Error::Refused(format!(
        "--onto-from must be a full lowercase hex object id of 40 or 64 characters, \
         not {parent:?}{hint}"
    )))
}

fn same_commit_patches(git: &dyn Git, parent: &str, old: &str, default: &str, new: &str) -> bool {
    let old_range = format!("{parent}..{old}");
    let new_range = format!("{default}..{new}");
    let (Ok(old_commits), Ok(new_commits)) = (
        output(git, &["rev-list", "--reverse", EOO, &old_range]),
        output(git, &["rev-list", "--reverse", EOO, &new_range]),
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
/// are C-quoted (`core.quotePath`, set for every private command; no `-z`), so the text is ASCII and no byte is lost when
/// it is read as UTF-8. Equal raw changes mean byte-identical results, whatever attributes,
/// filters or encodings say. A rebase where the default branch also changed one of these
/// files is therefore refused, and that commit must be restacked by hand.
fn patch(git: &dyn Git, commit: &str) -> Option<String> {
    let result = git
        .run(
            Place::Private,
            &[
                "diff-tree",
                "--no-commit-id",
                "-r",
                "--raw",
                "--no-abbrev",
                "--no-renames",
                "--ignore-submodules=none",
                EOO,
                commit,
            ],
        )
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

fn run_owned(git: &dyn Git, place: Place<'_>, args: &[String]) -> Result<Output, String> {
    let args: Vec<&str> = args.iter().map(String::as_str).collect();
    git.run(place, &args)
}

/// A private command whose trimmed output must not be empty.
fn required(git: &dyn Git, args: &[&str]) -> Result<String, Error> {
    let text = output(git, args)?;
    let text = text.trim();
    if text.is_empty() {
        return Err(Error::Refused(format!("git {} failed", args.join(" "))));
    }
    Ok(text.to_owned())
}

fn output(git: &dyn Git, args: &[&str]) -> Result<String, Error> {
    match git.run(Place::Private, args) {
        Ok(result) if result.success => Ok(result.text),
        Ok(_) => Err(Error::Refused(format!("git {} failed", args.join(" ")))),
        Err(error) => Err(Error::Refused(error)),
    }
}

#[cfg(test)]
mod tests;
