//! Match completed rerun attempts to their check runs.

use serde::Deserialize;

use super::workflows::ActionCheck;
use crate::gh::Gh;
use crate::github::get;
use crate::link::PullLink;

#[derive(Deserialize)]
struct Jobs {
    total_count: u64,
    jobs: Vec<Job>,
}

#[derive(Deserialize)]
struct Job {
    name: String,
    check_run_url: Option<String>,
}

pub(super) fn check(
    gh: &dyn Gh,
    link: &PullLink,
    run: u64,
    attempt: u64,
    checks: &[&ActionCheck],
    problems: &mut Vec<String>,
) {
    let path = format!(
        "{}/actions/runs/{run}/attempts/{attempt}/jobs?per_page=100",
        link.repo_path()
    );
    let result = get(gh, &path).and_then(|value| {
        serde_json::from_value::<Jobs>(value)
            .map_err(|error| crate::error::Error::Json(error.to_string()))
    });
    let jobs = match result {
        Ok(jobs) => jobs,
        Err(error) => {
            problems.push(format!(
                "The workflow run {run} attempt {attempt} jobs could not be read: {error}."
            ));
            return;
        }
    };
    if jobs.total_count > jobs.jobs.len() as u64 {
        problems.push(format!(
            "The workflow run {run} attempt {attempt} has {} jobs and only {} were read.",
            jobs.total_count,
            jobs.jobs.len()
        ));
        return;
    }
    for check in checks {
        let latest = checks
            .iter()
            .filter(|other| other.name == check.name)
            .map(|other| other.id)
            .max();
        let matches: Vec<_> = jobs
            .jobs
            .iter()
            .filter(|job| job.name == check.name)
            .collect();
        let id = matches
            .first()
            .and_then(|job| job.check_run_url.as_deref())
            .filter(|url| url.starts_with("https://"))
            .and_then(|url| url.rsplit_once("/check-runs/"))
            .filter(|(prefix, _)| {
                prefix
                    .to_ascii_lowercase()
                    .ends_with(&format!("/repos/{}/{}", link.owner, link.repo).to_ascii_lowercase())
            })
            .and_then(|(_, id)| id.parse::<u64>().ok());
        if matches.len() != 1 || id.is_none() || id != latest {
            problems.push(format!(
                "The Actions check {} cannot be tied to workflow run {run} attempt {attempt}.",
                check.name
            ));
        }
    }
}
