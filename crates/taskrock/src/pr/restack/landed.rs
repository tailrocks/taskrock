//! What has already landed bounds both sides of a restack, so `--onto-from` is never taken on
//! trust: every commit restack drops is in a pull request that was merged into the default
//! branch, and no commit it keeps is in one or already on the default branch. `range` still
//! checks that what is dropped is still in the files of the default branch.

use serde::Deserialize;

use crate::{error::Error, gh::Gh, github::get_all_on, link::PullLink};

use super::{
    EOO, Git, Place, Remote, network_outcome, output, range::is_ancestor, rebase, run_owned,
};

/// A pull request as `commits/<sha>/pulls` lists it.
#[derive(Deserialize)]
struct Pull {
    number: u64,
    merged_at: Option<String>,
    base: Base,
}

#[derive(Deserialize)]
struct Base {
    #[serde(rename = "ref")]
    name: String,
    repo: Repo,
}

#[derive(Deserialize)]
struct Repo {
    full_name: String,
}

/// The merged pull requests of one repository's default branch, as GitHub and its
/// `refs/pull/<number>/head` report them.
pub(super) struct Landed<'a> {
    pub(super) gh: &'a dyn Gh,
    pub(super) git: &'a dyn Git,
    pub(super) link: &'a PullLink,
    pub(super) default_branch: &'a str,
}

impl Landed<'_> {
    /// The pull requests merged into the default branch that GitHub lists for `commit`.
    fn pulls(&self, commit: &str) -> Result<Vec<u64>, Error> {
        let repository = self.link.repo_path();
        let path = format!("{repository}/commits/{commit}/pulls?per_page=100");
        let full_name = format!("{}/{}", self.link.owner, self.link.repo);
        let mut merged = Vec::new();
        for row in get_all_on(self.gh, "github.com", &path)? {
            let pull: Pull =
                serde_json::from_value(row).map_err(|error| Error::Json(error.to_string()))?;
            if pull.merged_at.is_some()
                && pull.base.name == self.default_branch
                && pull.base.repo.full_name.eq_ignore_ascii_case(&full_name)
            {
                merged.push(pull.number);
            }
        }
        Ok(merged)
    }

    /// The dropped side: `parent`, and so every commit below it, must be in the head of a pull
    /// request that was merged into the default branch. Fetches that head to prove it.
    ///
    /// # Errors
    ///
    /// Returns the refusal text when no such pull request holds `parent`, or the error of the
    /// read from GitHub or of the fetch.
    pub(super) fn check_parent(&self, remote: &Remote, parent: &str) -> Result<(), Error> {
        for number in self.pulls(parent)? {
            let fetch = rebase::fetch_pull_args(&remote.url, number);
            let fetched = run_owned(self.git, Place::Network(remote), &fetch);
            network_outcome(fetched, "fetch failed")?;
            if is_ancestor(self.git, parent, &format!("refs/pull/{number}/head")) {
                return Ok(());
            }
        }
        Err(Error::Refused(format!(
            "--onto-from {parent} is in no pull request that was merged into {}, so restack \
             cannot tell that it is the old parent. Nothing was pushed; pass the last commit of \
             the merged parent that the pull request holds, or restack by hand",
            self.default_branch
        )))
    }

    /// The kept side: no commit of `from..head` is on `default` or in a merged pull request.
    /// Replaying one would republish it, after a revert too.
    ///
    /// # Errors
    ///
    /// Returns the refusal text naming the first such commit, or the error of a read.
    pub(super) fn check_kept(&self, default: &str, from: &str, head: &str) -> Result<(), Error> {
        let range = format!("{from}..{head}");
        let kept = output(self.git, &["rev-list", EOO, &range])?;
        let (not_from, not_default) = (format!("^{from}"), format!("^{default}"));
        let own = output(self.git, &["rev-list", EOO, head, &not_from, &not_default])?;
        let refused = |why: String| {
            Err(Error::Refused(format!(
                "{why}. Nothing was pushed; pass the last commit of the merged parent that the \
                 pull request holds, or restack by hand"
            )))
        };
        for commit in kept.lines() {
            if !own.lines().any(|mine| mine == commit) {
                return refused(format!(
                    "the pull request would keep {commit}, which is already on {}",
                    self.default_branch
                ));
            }
            if let Some(number) = self.pulls(commit)?.first() {
                return refused(format!(
                    "the pull request would keep {commit} of pull request #{number}, which was \
                     merged into {}",
                    self.default_branch
                ));
            }
        }
        Ok(())
    }
}
