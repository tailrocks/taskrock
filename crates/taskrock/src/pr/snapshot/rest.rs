//! The REST reads of a snapshot.

use serde::Deserialize;
use serde::de::DeserializeOwned;

use super::time::Timestamp;
use super::{CheckFact, PullSnapshot, PullState, QueueFact, RequiredCheckFact, VerdictFact};
use crate::error::Error;
use crate::gh::Gh;
use crate::github::{get, get_all, get_dated, is_status};
use crate::link::PullLink;

mod check_runs;
pub(super) mod codex_status;

pub(super) use check_runs::check_runs;

/// The size of one page of a read that returns an object, so `get_all` cannot page it.
const PAGE: u64 = 100;
/// The start of the line that names the reviewer in the review of the manager.
const REVIEWER: &str = "Reviewer:";

/// What the branch rules of the base branch say.
#[derive(Debug, Default)]
pub(super) struct Rules {
    pub required_checks: Vec<String>,
    pub required_check_apps: Vec<RequiredCheckFact>,
    pub merge_queue: bool,
    /// Whether a rule makes a pull request wait for its review threads to be resolved. `None`
    /// when the rules could not be read.
    pub thread_resolution: Option<bool>,
}

#[derive(Deserialize)]
struct Pull {
    number: u64,
    node_id: String,
    state: String,
    #[serde(default)]
    merged: bool,
    merge_commit_sha: Option<String>,
    #[serde(default)]
    draft: bool,
    body: Option<String>,
    mergeable: Option<bool>,
    mergeable_state: Option<String>,
    base: Base,
    head: Head,
}

#[derive(Deserialize)]
struct Base {
    #[serde(rename = "ref")]
    name: String,
    repo: Option<Repo>,
}

#[derive(Deserialize)]
struct Head {
    #[serde(rename = "ref")]
    name: String,
    sha: String,
    repo: Option<Repo>,
}

#[derive(Deserialize)]
struct Repo {
    full_name: String,
    default_branch: Option<String>,
}

#[derive(Deserialize)]
struct Suites {
    total_count: u64,
    check_suites: Vec<Suite>,
}

#[derive(Deserialize)]
struct Suite {
    created_at: String,
}

/// One entry of the events of an issue.
#[derive(Deserialize)]
struct IssueEvent {
    event: String,
    created_at: Option<String>,
}

#[derive(Deserialize)]
struct Combined {
    total_count: u64,
    statuses: Vec<Status>,
}

#[derive(Deserialize)]
struct Status {
    context: String,
    state: String,
}

#[derive(Deserialize)]
struct Rule {
    #[serde(rename = "type")]
    kind: String,
    parameters: Option<Parameters>,
}

#[derive(Deserialize)]
struct Parameters {
    #[serde(default)]
    required_status_checks: Vec<Required>,
    #[serde(default)]
    required_review_thread_resolution: bool,
}

#[derive(Deserialize)]
struct Required {
    context: String,
    integration_id: Option<u64>,
}

/// A review.
#[derive(Deserialize)]
struct Note {
    body: Option<String>,
    submitted_at: Option<String>,
}

fn decode<T: DeserializeOwned>(value: serde_json::Value) -> Result<T, Error> {
    serde_json::from_value(value).map_err(|error| Error::Json(error.to_string()))
}

fn decode_all<T: DeserializeOwned>(values: Vec<serde_json::Value>) -> Result<Vec<T>, Error> {
    values.into_iter().map(decode).collect()
}

/// Read 1: `pulls/<n>`. The lists of the snapshot are empty.
pub(super) fn pull(gh: &dyn Gh, link: &PullLink) -> Result<PullSnapshot, Error> {
    let (value, date) = get_dated(gh, &link.api_path())?;
    let pull: Pull = decode(value)?;
    let read_at = date.as_deref().and_then(Timestamp::parse_http_date);
    let problems = if read_at.is_none() {
        vec!["GitHub sent no readable Date header with the pull request, so no wait can be measured.".to_owned()]
    } else {
        Vec::new()
    };
    let base = pull
        .base
        .repo
        .ok_or_else(|| Error::Json("pulls: the base has no repository".to_owned()))?;
    let cross_repository = pull
        .head
        .repo
        .as_ref()
        .is_none_or(|repo| repo.full_name != base.full_name);
    let state = match (pull.state.as_str(), pull.merged) {
        ("open", _) => PullState::Open,
        (_, true) => PullState::Merged,
        _ => PullState::Closed,
    };
    Ok(PullSnapshot {
        number: pull.number,
        node_id: pull.node_id,
        state,
        merge_commit: pull.merge_commit_sha.filter(|_| state == PullState::Merged),
        draft: pull.draft,
        body: pull.body.unwrap_or_default(),
        base_ref: pull.base.name,
        head_ref: pull.head.name,
        head_repo: pull.head.repo.map(|repo| repo.full_name),
        head_sha: pull.head.sha,
        default_branch: base.default_branch.unwrap_or_default(),
        cross_repository,
        mergeable: pull.mergeable,
        mergeable_state: pull.mergeable_state.unwrap_or_else(|| "unknown".to_owned()),
        checks: Vec::new(),
        check_sources: Vec::new(),
        required_checks: Vec::new(),
        required_check_apps: Vec::new(),
        verdicts: Vec::new(),
        threads: Vec::new(),
        queue: QueueFact {
            has_queue: false,
            entry: None,
        },
        bot_states: Vec::new(),
        unreadable_states: Vec::new(),
        review_ledger: super::ReviewLedger::default(),
        requests: Vec::new(),
        head_since: None,
        read_at: read_at.unwrap_or_default(),
        thread_resolution: None,
        problems,
        threads_unread: Vec::new(),
    })
}

/// The first time GitHub created a check suite for this commit.
pub(super) fn check_suites(
    gh: &dyn Gh,
    link: &PullLink,
    head: &str,
) -> Result<Option<Timestamp>, Error> {
    let path = format!(
        "{}/commits/{head}/check-suites?per_page={PAGE}",
        link.repo_path()
    );
    let stdout = gh.run(&["api", "--paginate", "--slurp", &path], None)?;
    let pages: Vec<Suites> =
        serde_json::from_str(&stdout).map_err(|error| Error::Json(error.to_string()))?;
    let Some(count) = pages.first().map(|page| page.total_count) else {
        return Err(Error::Json("no check suite page was returned".into()));
    };
    let suites = pages.into_iter().flat_map(|page| page.check_suites);
    let mut earliest: Option<Timestamp> = None;
    let mut seen = 0;
    for suite in suites {
        seen += 1;
        let time = Timestamp::parse(&suite.created_at)
            .ok_or_else(|| Error::Json("a check suite has no readable creation time".into()))?;
        earliest = Some(earliest.map_or(time, |old| old.min(time)));
    }
    if seen < count {
        return Err(Error::Json(format!(
            "only {seen} of {count} check suites were read"
        )));
    }
    Ok(earliest)
}

/// The last time the pull request was marked ready for review. `None` when it never was a draft.
pub(super) fn ready_for_review(gh: &dyn Gh, link: &PullLink) -> Result<Option<Timestamp>, Error> {
    let path = format!(
        "{}/issues/{}/events?per_page={PAGE}",
        link.repo_path(),
        link.number
    );
    let mut latest = None;
    for event in decode_all::<IssueEvent>(get_all(gh, &path)?)? {
        if event.event == "ready_for_review" {
            let at = event.created_at.as_deref().and_then(Timestamp::parse);
            let at = at.ok_or_else(|| Error::Json("an event has no readable time".into()))?;
            latest = latest.max(Some(at));
        }
    }
    Ok(latest)
}

/// Read 3: the combined commit status of the head commit.
pub(super) fn statuses(
    gh: &dyn Gh,
    link: &PullLink,
    head: &str,
    problems: &mut Vec<String>,
) -> Result<Vec<CheckFact>, Error> {
    let path = format!("{}/commits/{head}/status?per_page={PAGE}", link.repo_path());
    let combined: Combined = decode(get(gh, &path)?)?;
    if combined.total_count > combined.statuses.len() as u64 {
        problems.push(format!(
            "The head commit has {} commit statuses and only {} were read.",
            combined.total_count,
            combined.statuses.len()
        ));
    }
    let mut facts = Vec::new();
    for status in combined.statuses {
        let (completed, conclusion) = match status.state.as_str() {
            "success" => (true, Some("success")),
            "failure" | "error" => (true, Some("failure")),
            "pending" => (false, None),
            other => {
                problems.push(format!(
                    "The commit status {} has the unknown state {other}.",
                    status.context
                ));
                (false, None)
            }
        };
        facts.push(CheckFact {
            name: status.context,
            completed,
            conclusion: conclusion.map(str::to_owned),
        });
    }
    Ok(facts)
}

/// Read 4: the rules of the base branch. No access or no rules is not an error.
pub(super) fn rules(gh: &dyn Gh, link: &PullLink, base: &str) -> Result<Rules, Error> {
    let path = format!("{}/rules/branches/{base}", link.repo_path());
    let values = match get_all(gh, &path) {
        Ok(values) => values,
        Err(error) if is_status(&error, 403) || is_status(&error, 404) => {
            return Ok(Rules::default());
        }
        Err(error) => return Err(error),
    };
    let mut found = Rules {
        thread_resolution: Some(false),
        ..Rules::default()
    };
    for rule in decode_all::<Rule>(values)? {
        match rule.kind.as_str() {
            "merge_queue" => found.merge_queue = true,
            "pull_request" => {
                let on = rule
                    .parameters
                    .is_some_and(|p| p.required_review_thread_resolution);
                found.thread_resolution = Some(on || found.thread_resolution == Some(true));
            }
            "required_status_checks" => {
                let required = rule
                    .parameters
                    .into_iter()
                    .flat_map(|p| p.required_status_checks)
                    .map(|r| RequiredCheckFact {
                        context: r.context,
                        integration_id: r.integration_id,
                    })
                    .collect::<Vec<_>>();
                found
                    .required_checks
                    .extend(required.iter().map(|required| required.context.clone()));
                found.required_check_apps.extend(required);
            }
            _ => {}
        }
    }
    found.required_checks.sort();
    found.required_checks.dedup();
    found
        .required_check_apps
        .sort_by(|a, b| a.context.cmp(&b.context));
    found
        .required_check_apps
        .dedup_by(|a, b| a.context == b.context && a.integration_id == b.integration_id);
    Ok(found)
}

/// Read 5: the verdicts in the reviews. The only source of a verdict: every agent posts as one
/// account, so an issue comment could not be told from a reviewer's word.
pub(super) fn reviews(gh: &dyn Gh, link: &PullLink) -> Result<Vec<VerdictFact>, Error> {
    let path = format!("{}/reviews?per_page={PAGE}", link.api_path());
    let notes = decode_all::<Note>(get_all(gh, &path)?)?;
    Ok(notes
        .iter()
        .filter_map(|note| verdict(note.body.as_deref()?, note.submitted_at.as_deref()?))
        .collect())
}

/// The verdict of a review body that has a line starting with `Reviewer:` and whose last
/// non-blank line is `VERDICT: PASS head=<40 hex>` or `VERDICT: FAIL head=<40 hex>`. The head is
/// lowercased, so that it equals a SHA of GitHub.
pub(super) fn verdict(body: &str, at: &str) -> Option<VerdictFact> {
    body.lines().find(|line| line.starts_with(REVIEWER))?;
    let line = body.lines().map(str::trim).rfind(|line| !line.is_empty())?;
    let (word, head) = line.strip_prefix("VERDICT: ")?.split_once(" head=")?;
    let pass = match word {
        "PASS" => true,
        "FAIL" => false,
        _ => return None,
    };
    let sha = head.len() == 40 && head.bytes().all(|byte| byte.is_ascii_hexdigit());
    sha.then(|| VerdictFact {
        pass,
        head: head.to_ascii_lowercase(),
        at: at.to_owned(),
    })
}
