//! The milestone numbers of the draft's repositories.

use std::collections::{BTreeMap, BTreeSet};

use serde_json::{Map, Value};

use crate::draft::{Draft, ParentMilestones};
use crate::error::Error;
use crate::gh::Gh;
use crate::github::{get_all, send};
use crate::link::ascii_case_key;

#[cfg(test)]
mod tests;

/// The milestone number by repository and title. Reads the milestones of
/// every repository and checks the plan's `milestone` and the milestones
/// inherited from link parents in each of them first, so a missing one stops
/// `apply` before any `POST`. Then creates a milestone the repository
/// lacks, once per title, unless `dry_run` skips every `POST`. An inherited
/// title is looked up, never created.
///
/// # Errors
///
/// Returns [`Error::Project`] when a repository lacks the plan's
/// `milestone` and no issue of it creates the milestone, or lacks an
/// inherited milestone, [`Error::Gh`] when
/// `gh` fails, [`Error::Json`] when an entry has no numeric `number` or no
/// string `title`.
pub(super) fn milestone_numbers(
    gh: &dyn Gh,
    draft: &Draft,
    parents: &ParentMilestones,
    dry_run: bool,
) -> Result<BTreeMap<(String, String), u64>, Error> {
    let mut listings = Vec::new();
    let mut numbers = BTreeMap::new();
    for repo in draft_repos(draft) {
        let have = listed(gh, &repo)?;
        check_plan_milestone(draft, &repo, &have)?;
        for (title, number) in inherited_numbers(draft, &repo, parents, &have)? {
            numbers.insert((ascii_case_key(&repo), title), number);
        }
        listings.push((repo, have));
    }
    for (repo, have) in listings {
        for title in wanted_titles(draft, &repo) {
            if let Some(number) = have.get(&title) {
                numbers.insert((ascii_case_key(&repo), title), *number);
            } else if !dry_run {
                let number = create(gh, &repo, &title, description(draft, &title))?;
                numbers.insert((ascii_case_key(&repo), title), number);
            }
        }
        if let Some(title) = &draft.plan.milestone
            && let Some(number) = have.get(title)
        {
            numbers.insert((ascii_case_key(&repo), title.clone()), *number);
        }
    }
    Ok(numbers)
}

/// Fails when an issue of `repo` gets the plan's `milestone` and `repo` has
/// no milestone of that title. A milestone that an issue of `repo` names
/// and `apply` creates counts as present, in a dry run as in a real run.
/// `taskrock setup` creates the others.
fn check_plan_milestone(
    draft: &Draft,
    repo: &str,
    have: &BTreeMap<String, u64>,
) -> Result<(), Error> {
    let Some(title) = &draft.plan.milestone else {
        return Ok(());
    };
    let used = draft.issues.iter().any(|issue| {
        ascii_case_key(&issue.repo) == ascii_case_key(repo) && issue.milestone.is_none()
    });
    if used && !have.contains_key(title) && !wanted_titles(draft, repo).contains(title) {
        return Err(Error::Project(format!(
            "no milestone {title} in {repo}. Run taskrock setup"
        )));
    }
    Ok(())
}

/// The numbers of the milestones the issues of `repo` inherit, by title.
/// Fails when `repo` lacks one: `apply` never creates it.
fn inherited_numbers(
    draft: &Draft,
    repo: &str,
    parents: &ParentMilestones,
    have: &BTreeMap<String, u64>,
) -> Result<BTreeMap<String, u64>, Error> {
    let mut numbers = BTreeMap::new();
    for issue in draft
        .issues
        .iter()
        .filter(|issue| ascii_case_key(&issue.repo) == ascii_case_key(repo))
    {
        let Some(title) = draft.inherited(issue, parents) else {
            continue;
        };
        let number = have.get(title).ok_or_else(|| {
            Error::Project(format!(
                "no milestone {title} in {repo}. Run taskrock setup"
            ))
        })?;
        numbers.insert(title.to_owned(), *number);
    }
    Ok(numbers)
}

/// Every repository the draft uses, in first-use order.
fn draft_repos(draft: &Draft) -> Vec<String> {
    let mut seen = BTreeSet::new();
    let mut repos = Vec::new();
    for repo in std::iter::once(&draft.plan.repo).chain(draft.issues.iter().map(|i| &i.repo)) {
        if seen.insert(ascii_case_key(repo)) {
            repos.push(repo.clone());
        }
    }
    repos
}

/// The milestone titles the issues of `repo` use, in first-use order.
fn wanted_titles(draft: &Draft, repo: &str) -> Vec<String> {
    let mut seen = BTreeSet::new();
    let mut titles = Vec::new();
    for issue in &draft.issues {
        if let Some(title) = &issue.milestone
            && ascii_case_key(&issue.repo) == ascii_case_key(repo)
            && seen.insert(title.clone())
        {
            titles.push(title.clone());
        }
    }
    titles
}

/// The milestone numbers `repo` already has, by title.
fn listed(gh: &dyn Gh, repo: &str) -> Result<BTreeMap<String, u64>, Error> {
    let mut have = BTreeMap::new();
    let path = format!("repos/{repo}/milestones?state=all&per_page=100");
    for value in get_all(gh, &path)? {
        let title = value["title"]
            .as_str()
            .ok_or_else(|| Error::Json("title".to_owned()))?;
        let number = value["number"]
            .as_u64()
            .ok_or_else(|| Error::Json("number".to_owned()))?;
        have.insert(title.to_owned(), number);
    }
    Ok(have)
}

/// The description the plan gives `title`, if it gives one.
fn description(draft: &Draft, title: &str) -> Option<String> {
    draft
        .plan
        .milestones
        .iter()
        .find(|milestone| milestone.title == title)
        .and_then(|milestone| milestone.description.clone())
}

/// Creates the milestone and returns its number.
fn create(gh: &dyn Gh, repo: &str, title: &str, description: Option<String>) -> Result<u64, Error> {
    let mut body = Map::new();
    body.insert("title".to_owned(), Value::String(title.to_owned()));
    if let Some(text) = description {
        body.insert("description".to_owned(), Value::String(text));
    }
    let answer = send(
        gh,
        "POST",
        &format!("repos/{repo}/milestones"),
        &Value::Object(body),
    )?;
    answer["number"]
        .as_u64()
        .ok_or_else(|| Error::Json("number".to_owned()))
}
