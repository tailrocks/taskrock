//! Conservative veto for required Actions checks before their newer job exists.

use crate::gh::Gh;
use crate::github::get;
use crate::link::PullLink;
use crate::pr::snapshot::{CheckFact, CheckSource, PullSnapshot, counting};
use serde::Deserialize;

#[cfg(test)]
mod tests;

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

pub(super) fn veto(gh: &dyn Gh, link: &PullLink, snapshot: &mut PullSnapshot) {
    if snapshot.required_checks.is_empty() {
        return;
    }
    // The runs are the ones the snapshot read twice and found stable, so none is missing.
    let checks = snapshot.check_sources.clone();
    let candidates: Vec<_> = snapshot
        .required_checks
        .iter()
        .flat_map(|name| counting::runs(&checks, &snapshot.required_check_apps, name))
        .filter(|check| check.app_slug.as_deref() == Some("github-actions"))
        .collect();
    if candidates.is_empty() {
        return;
    }
    let Some(runs) = read_runs(gh, link, snapshot) else {
        return;
    };
    for check in candidates {
        assess(check, &checks, &runs.workflow_runs, snapshot);
    }
}

fn read_runs(gh: &dyn Gh, link: &PullLink, snapshot: &mut PullSnapshot) -> Option<Runs> {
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

fn assess(check: &CheckSource, checks: &[CheckSource], runs: &[Run], snapshot: &mut PullSnapshot) {
    let matches: Vec<_> = runs
        .iter()
        .filter(|run| {
            Some(run.check_suite_id) == check.suite_id && run.head_sha == snapshot.head_sha
        })
        .collect();
    if check.suite_id.is_none() || matches.len() != 1 {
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
    check: &CheckSource,
    checks: &[CheckSource],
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

fn has_check(check: &CheckSource, checks: &[CheckSource], run: &Run) -> bool {
    checks.iter().any(|found| {
        found.name == check.name
            && found.suite_id == Some(run.check_suite_id)
            && found.app_slug.as_deref() == Some("github-actions")
    })
}
