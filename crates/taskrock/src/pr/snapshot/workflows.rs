//! Relate required Actions checks to later runs of the same workflow.

use serde::Deserialize;

use super::CheckFact;
use crate::gh::Gh;
use crate::github::get;
use crate::link::PullLink;

pub(super) struct ActionCheck {
    pub name: String,
    pub suite: Option<u64>,
    pub id: u64,
    pub app_id: Option<u64>,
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
    head_branch: Option<String>,
    event: String,
    status: String,
    #[serde(rename = "run_attempt")]
    attempt: u64,
    created_at: String,
}

pub(super) fn read(
    gh: &dyn Gh,
    link: &PullLink,
    head: &str,
    checks_read: &mut super::rest::Checks,
    required: &[String],
    checks: &mut Vec<CheckFact>,
    problems: &mut Vec<String>,
) {
    let actions = &checks_read.actions;
    let relevant: Vec<_> = actions
        .iter()
        .filter(|check| required.is_empty() || required.contains(&check.name))
        .collect();
    if relevant.is_empty() {
        return;
    }
    let path = format!(
        "{}/actions/runs?head_sha={head}&per_page=100",
        link.repo_path()
    );
    let result = get(gh, &path).and_then(|value| {
        serde_json::from_value::<Runs>(value).map_err(|e| crate::error::Error::Json(e.to_string()))
    });
    let runs = match result {
        Ok(runs) => runs,
        Err(error) => {
            problems.push(format!(
                "The Actions workflow runs could not be read: {error}."
            ));
            return;
        }
    };
    if runs.total_count > runs.workflow_runs.len() as u64 {
        problems.push(format!(
            "The head has {} workflow runs and only {} were read.",
            runs.total_count,
            runs.workflow_runs.len()
        ));
        return;
    }
    discard_superseded(
        &relevant,
        actions,
        &runs.workflow_runs,
        &mut checks_read.scoped,
    );
    check_ambiguity(&relevant, &runs.workflow_runs, problems);
    for check in relevant {
        evaluate(
            &check.name,
            check.suite,
            actions,
            &runs.workflow_runs,
            checks,
            problems,
        );
    }
    for run in runs
        .workflow_runs
        .iter()
        .filter(|run| run.attempt > 1 && run.status == "completed")
    {
        let matching: Vec<_> = actions
            .iter()
            .filter(|check| {
                check.suite == Some(run.check_suite_id)
                    && (required.is_empty() || required.contains(&check.name))
                    && newer(run, &runs.workflow_runs).is_none()
            })
            .collect();
        if !matching.is_empty() {
            super::workflow_jobs::check(gh, link, run.id, run.attempt, &matching, problems);
        }
    }
}

fn check_ambiguity(relevant: &[&ActionCheck], runs: &[Run], problems: &mut Vec<String>) {
    for check in relevant {
        let name = &check.name;
        let mut workflows = Vec::new();
        for check in relevant.iter().filter(|check| check.name == *name) {
            if let Some(run) = runs
                .iter()
                .find(|run| Some(run.check_suite_id) == check.suite)
                && !workflows.contains(&run.workflow_id)
            {
                workflows.push(run.workflow_id);
            }
        }
        if workflows.len() > 1 {
            problems.push(format!(
                "The Actions check {name} maps to multiple workflows."
            ));
        }
    }
}

fn discard_superseded(
    relevant: &[&ActionCheck],
    actions: &[ActionCheck],
    runs: &[Run],
    scoped: &mut Vec<super::sources::ScopedCheck>,
) {
    for check in relevant {
        if let Some(old) = runs
            .iter()
            .find(|run| Some(run.check_suite_id) == check.suite)
            && let Some(current) = newer(old, runs)
            && actions.iter().any(|candidate| {
                candidate.name == check.name
                    && candidate.app_id == check.app_id
                    && candidate.suite == Some(current.check_suite_id)
            })
        {
            scoped.retain(|candidate| candidate.id != check.id);
        }
    }
}

fn evaluate(
    name: &str,
    suite: Option<u64>,
    actions: &[ActionCheck],
    runs: &[Run],
    checks: &mut Vec<CheckFact>,
    problems: &mut Vec<String>,
) {
    let matches: Vec<_> = runs
        .iter()
        .filter(|run| Some(run.check_suite_id) == suite)
        .collect();
    if suite.is_none() || matches.len() != 1 {
        problems.push(format!(
            "The Actions check {name} has no unique workflow run mapping."
        ));
        return;
    }
    let old = matches[0];
    if old.head_branch.is_none() {
        problems.push(format!("The workflow run of {name} has no head branch."));
        return;
    }
    if runs.iter().any(|run| {
        run.workflow_id == old.workflow_id
            && run.event == old.event
            && run.head_branch.is_none()
            && (run.created_at.as_str(), run.id) > (old.created_at.as_str(), old.id)
    }) {
        problems.push(format!(
            "A newer workflow run of {name} has no head branch."
        ));
    }
    let newer = newer(old, runs);
    if newer.is_none() && old.attempt > 1 && old.status != "completed" {
        checks.push(CheckFact {
            name: name.to_owned(),
            completed: false,
            conclusion: None,
        });
    }
    if let Some(run) = newer {
        let present = actions
            .iter()
            .any(|check| check.name == name && check.suite == Some(run.check_suite_id));
        if !present {
            if run.status == "completed" {
                problems.push(format!(
                    "The newer workflow run of {name} completed without the check."
                ));
            } else {
                checks.push(CheckFact {
                    name: name.to_owned(),
                    completed: false,
                    conclusion: None,
                });
            }
        }
    }
}

fn newer<'a>(old: &Run, runs: &'a [Run]) -> Option<&'a Run> {
    runs.iter()
        .filter(|run| {
            run.workflow_id == old.workflow_id
                && run.head_branch == old.head_branch
                && run.event == old.event
                && (run.created_at.as_str(), run.id) > (old.created_at.as_str(), old.id)
        })
        .max_by_key(|run| (run.created_at.as_str(), run.id))
}
