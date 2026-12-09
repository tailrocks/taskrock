//! Conservative veto for required Actions checks before their newer job exists.

use crate::error::Error;
use crate::gh::Gh;
use crate::github::get;
use crate::link::PullLink;
use crate::pr::snapshot::{CheckFact, PullSnapshot};
use serde::Deserialize;
use std::cell::RefCell;
use std::collections::BTreeMap;

#[cfg(test)]
mod tests;

pub(super) struct Capture<'a> {
    gh: &'a dyn Gh,
    /// The newest body of each page of the check runs, by page number.
    checks: RefCell<BTreeMap<u64, String>>,
    rules: RefCell<Option<String>>,
}

impl<'a> Capture<'a> {
    pub(super) fn new(gh: &'a dyn Gh) -> Self {
        Self {
            gh,
            checks: RefCell::new(BTreeMap::new()),
            rules: RefCell::new(None),
        }
    }
}

impl Gh for Capture<'_> {
    fn run(&self, args: &[&str], input: Option<&str>) -> Result<String, Error> {
        let result = self.gh.run(args, input);
        if args.iter().any(|arg| arg.contains("/check-runs?"))
            && let Ok(body) = &result
        {
            let page = args
                .iter()
                .find_map(|arg| arg.split("page=").nth(1)?.parse().ok())
                .unwrap_or(1);
            self.checks.borrow_mut().insert(page, body.clone());
        }
        if args.iter().any(|arg| arg.contains("/rules/branches/"))
            && let Ok(body) = &result
        {
            *self.rules.borrow_mut() = Some(body.clone());
        }
        result
    }
}

#[derive(Deserialize)]
struct Checks {
    total_count: u64,
    check_runs: Vec<Check>,
}
#[derive(Deserialize)]
struct Check {
    id: u64,
    name: String,
    app: Option<App>,
    #[serde(rename = "check_suite")]
    suite: Option<Suite>,
}
#[derive(Deserialize)]
struct App {
    slug: Option<String>,
    id: Option<u64>,
}
#[derive(Deserialize)]
struct Suite {
    id: u64,
}
#[derive(Deserialize)]
struct Runs {
    total_count: u64,
    workflow_runs: Vec<Run>,
}
#[derive(Deserialize)]
struct Run {
    id: u64,
    workflow_id: u64,
    check_suite_id: u64,
    head_sha: String,
    head_branch: Option<String>,
    head_repository: Option<Repository>,
    event: String,
    status: String,
    created_at: String,
}

#[derive(Deserialize)]
struct Repository {
    full_name: Option<String>,
}

fn required_app(rules: &str, name: &str, id: Option<u64>) -> Option<bool> {
    let pages: Vec<Vec<serde_json::Value>> = serde_json::from_str(rules).ok()?;
    let required = pages
        .iter()
        .flatten()
        .filter(|rule| rule["type"] == "required_status_checks")
        .flat_map(|rule| {
            rule["parameters"]["required_status_checks"]
                .as_array()
                .into_iter()
                .flatten()
        })
        .filter(|rule| rule["context"] == name);
    let mut pins = Vec::new();
    for rule in required {
        pins.push(rule["integration_id"].as_u64());
    }
    if pins.contains(&None) {
        return Some(true);
    }
    id.map(|id| pins.contains(&Some(id)))
}

/// The check runs of every page read, as one answer. The total is the one of the first page.
fn merged_checks(pages: &BTreeMap<u64, String>) -> Option<Checks> {
    let mut merged: Option<Checks> = None;
    for body in pages.values() {
        let page: Checks = serde_json::from_str(body).ok()?;
        match merged.as_mut() {
            Some(merged) => merged.check_runs.extend(page.check_runs),
            None => merged = Some(page),
        }
    }
    merged
}

pub(super) fn veto(gh: &Capture<'_>, link: &PullLink, snapshot: &mut PullSnapshot) {
    if snapshot.required_checks.is_empty() {
        return;
    }
    let Some(checks) = merged_checks(&gh.checks.borrow()) else {
        snapshot
            .problems
            .push("The check sources could not be read.".into());
        return;
    };
    let rules = gh.rules.borrow();
    let mut missing_app = false;
    let candidates: Vec<_> = snapshot
        .required_checks
        .iter()
        .filter_map(|name| {
            checks
                .check_runs
                .iter()
                .filter(|check| check.name == *name)
                .max_by_key(|check| check.id)
                .filter(|check| {
                    check.app.as_ref().and_then(|app| app.slug.as_deref()) == Some("github-actions")
                })
                .filter(|check| {
                    let id = check.app.as_ref().and_then(|app| app.id);
                    let matched = rules
                        .as_deref()
                        .and_then(|rules| required_app(rules, name, id));
                    if matched.is_none() {
                        missing_app = true;
                    }
                    matched.unwrap_or(false)
                })
        })
        .collect();
    if missing_app {
        snapshot
            .problems
            .push("A required Actions check has no identifiable app.".into());
    }
    if candidates.is_empty() {
        return;
    }
    if checks.total_count > checks.check_runs.len() as u64 {
        snapshot
            .problems
            .push("The required check sources were truncated.".into());
        return;
    }
    let Some(runs) = read_runs(gh, link, snapshot) else {
        return;
    };
    for check in candidates {
        assess(check, &checks.check_runs, &runs.workflow_runs, snapshot);
    }
}

fn read_runs(gh: &Capture<'_>, link: &PullLink, snapshot: &mut PullSnapshot) -> Option<Runs> {
    let path = format!(
        "{}/actions/runs?head_sha={}&per_page=100",
        link.repo_path(),
        snapshot.head_sha
    );
    let Some(runs): Option<Runs> = get(gh, &path)
        .ok()
        .and_then(|v| serde_json::from_value(v).ok())
    else {
        snapshot
            .problems
            .push("The Actions workflow runs could not be read.".into());
        return None;
    };
    if runs.total_count > runs.workflow_runs.len() as u64 {
        snapshot
            .problems
            .push("The Actions workflow runs were truncated.".into());
        return None;
    }
    Some(runs)
}

fn assess(check: &Check, checks: &[Check], runs: &[Run], snapshot: &mut PullSnapshot) {
    let matches: Vec<_> = runs
        .iter()
        .filter(|run| {
            Some(run.check_suite_id) == check.suite.as_ref().map(|s| s.id)
                && run.head_sha == snapshot.head_sha
        })
        .collect();
    if check.suite.is_none() || matches.len() != 1 {
        snapshot.problems.push(format!(
            "The Actions check {} has no unique workflow mapping.",
            check.name
        ));
        return;
    }
    let old = matches[0];
    if old.event == "workflow_dispatch" {
        snapshot.problems.push(format!(
            "The Actions check {} came from a manual workflow.",
            check.name
        ));
        return;
    }
    if old.event != "pull_request" && old.event != "pull_request_target" {
        return;
    }
    let Some(repo) = snapshot.head_repo.as_deref() else {
        snapshot
            .problems
            .push("The pull request head has no repository.".into());
        return;
    };
    if !same_repo(old, repo) {
        snapshot.problems.push(format!(
            "The workflow of {} has no matching head repository.",
            check.name
        ));
        return;
    }
    let Some(branch) = &old.head_branch else {
        snapshot
            .problems
            .push(format!("The workflow of {} has no branch.", check.name));
        return;
    };
    if branch != &snapshot.head_ref {
        return;
    }
    assess_newer(check, checks, runs, snapshot, old);
}

fn assess_newer(
    check: &Check,
    checks: &[Check],
    runs: &[Run],
    snapshot: &mut PullSnapshot,
    old: &Run,
) {
    let Some(branch) = &old.head_branch else {
        return;
    };
    let Some(repo) = snapshot.head_repo.as_deref() else {
        return;
    };
    let mut candidates = runs.iter().filter(|run| {
        run.head_sha == snapshot.head_sha
            && run.workflow_id == old.workflow_id
            && run.event == old.event
            && (run.created_at.as_str(), run.id) > (old.created_at.as_str(), old.id)
            && run.status != "completed"
            && !has_check(check, checks, run)
    });
    if candidates.clone().any(|run| {
        run.head_branch.as_ref().is_none_or(|value| value == branch)
            && run
                .head_repository
                .as_ref()
                .and_then(|r| r.full_name.as_deref())
                .is_none()
    }) {
        snapshot.problems.push(format!(
            "A newer workflow of {} has no head repository.",
            check.name
        ));
    }
    if candidates
        .clone()
        .any(|run| run.head_branch.is_none() && same_repo(run, repo))
    {
        snapshot
            .problems
            .push(format!("A newer workflow of {} has no branch.", check.name));
    }
    if candidates.any(|run| run.head_branch.as_ref() == Some(branch) && same_repo(run, repo)) {
        snapshot.checks.push(CheckFact {
            name: check.name.clone(),
            completed: false,
            conclusion: None,
        });
    }
}

fn same_repo(run: &Run, repo: &str) -> bool {
    run.head_repository
        .as_ref()
        .and_then(|r| r.full_name.as_deref())
        .is_some_and(|name| name.eq_ignore_ascii_case(repo))
}

fn has_check(check: &Check, checks: &[Check], run: &Run) -> bool {
    checks.iter().any(|found| {
        found.name == check.name
            && found
                .suite
                .as_ref()
                .is_some_and(|suite| suite.id == run.check_suite_id)
            && found.app.as_ref().and_then(|app| app.slug.as_deref()) == Some("github-actions")
    })
}
