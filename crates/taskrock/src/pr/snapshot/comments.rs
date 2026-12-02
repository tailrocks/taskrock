//! Read 6: the issue comments. Two kinds matter: the review state that a bot keeps, and the
//! requests that `taskrock pr request-review` posted.

use serde::Deserialize;

use self::edits::Edit;
use super::time::Timestamp;
use super::{BotReview, BotState, BotStatus, ReviewRequest};
use crate::error::Error;
use crate::gh::Gh;
use crate::github::get_all;
use crate::link::PullLink;

mod edits;

const PAGE: u64 = 100;
const STATE_MARKER: &str = "<!-- codex-review-state:v1 ";
const REQUEST_MARKER: &str = "<!-- taskrock-review-request:v1 ";

/// What the comments hold, in the order of the comments.
#[derive(Debug, Default)]
pub(super) struct Found {
    pub states: Vec<BotState>,
    pub requests: Vec<ReviewRequest>,
}

#[derive(Deserialize)]
struct Comment {
    id: u64,
    body: Option<String>,
    created_at: Option<String>,
    updated_at: Option<String>,
    user: Option<User>,
}

#[derive(Deserialize)]
struct User {
    login: String,
}

#[derive(Deserialize)]
struct State {
    code_review: Review,
    security_review: Review,
}

#[derive(Deserialize)]
struct Review {
    commit_sha: String,
    status: String,
    #[serde(default)]
    has_unresolved_findings: Option<bool>,
}

/// The hidden line that makes a request findable again: a request is at most once for one
/// head and one login, so the line names both. Anything may post it, because it can only delay
/// a request, never satisfy a review.
#[must_use]
pub fn request_marker(head: &str, login: &str) -> String {
    format!("{REQUEST_MARKER}head={head} login={login} -->")
}

/// Read 6: the review state of each author and the review requests. The state of an App counts
/// only when the App wrote its body last: the comments are read first and their last edits
/// after, so an edit that changed a body that was read is seen.
pub(super) fn read(
    gh: &dyn Gh,
    link: &PullLink,
    problems: &mut Vec<String>,
) -> Result<Found, Error> {
    let path = format!(
        "{}/issues/{}/comments?per_page={PAGE}",
        link.repo_path(),
        link.number
    );
    let values = get_all(gh, &path)?;
    let mut found = Found::default();
    let mut states = Vec::new();
    for value in values {
        let comment: Comment =
            serde_json::from_value(value).map_err(|error| Error::Json(error.to_string()))?;
        let (Some(body), Some(user)) = (comment.body.as_deref(), comment.user.as_ref()) else {
            continue;
        };
        let created = comment.created_at.as_deref().and_then(Timestamp::parse);
        let seen = comment
            .updated_at
            .as_deref()
            .and_then(Timestamp::parse)
            .or(created);
        if let Some(request) = request(body, created) {
            found.requests.push(request);
        }
        match state(body, &user.login, seen) {
            Some(Ok(state)) => states.push((comment.id, state)),
            // A person can post the marker too: only an App is worth a problem.
            Some(Err(error)) if is_app(&user.login) => {
                problems.push(format!(
                    "The review state of {} does not parse: {error}.",
                    user.login
                ));
            }
            Some(Err(_)) | None => {}
        }
    }
    found.states = trusted(gh, link, states, problems);
    Ok(found)
}

/// Whether `login` is an App: only an App has a login that no user account can hold.
fn is_app(login: &str) -> bool {
    login.to_ascii_lowercase().ends_with("[bot]")
}

/// The states whose body the App that is its author wrote last, in their order. A state of an
/// App that someone else edited is a problem: it is the text of that someone. A state of a login
/// that is not an App is kept as it is, because it never attests a head.
fn trusted(
    gh: &dyn Gh,
    link: &PullLink,
    states: Vec<(u64, BotState)>,
    problems: &mut Vec<String>,
) -> Vec<BotState> {
    if !states.iter().any(|(_, state)| is_app(&state.login)) {
        return states.into_iter().map(|(_, state)| state).collect();
    }
    let edits = match edits::read(gh, link) {
        Ok(edits) => edits,
        Err(error) => {
            problems.push(format!(
                "The last edits of the comments could not be read, so no review state is trusted: {error}."
            ));
            return Vec::new();
        }
    };
    let mut kept = Vec::new();
    for (id, state) in states {
        let edit = edits.get(&id).unwrap_or(&Edit::Unknown);
        if !is_app(&state.login) || edit.is_written_by(&state.login) {
            kept.push(state);
        } else {
            problems.push(format!(
                "The review state of {} was last edited by {}, not by {}, so it is not trusted.",
                state.login,
                edit.editor(),
                state.login
            ));
        }
    }
    kept
}

/// The request in a comment body, or `None` when it has no marker or no readable time.
fn request(body: &str, at: Option<Timestamp>) -> Option<ReviewRequest> {
    let (_, after) = body.split_once(REQUEST_MARKER)?;
    let line = after.split_once(" -->").map_or(after, |(line, _)| line);
    let (head, login) = line.strip_prefix("head=")?.split_once(" login=")?;
    Some(ReviewRequest {
        login: login.to_owned(),
        head: head.to_ascii_lowercase(),
        at: at?,
    })
}

/// The review state in a comment body: `None` when it has none. An unreadable time is a
/// failure, because a state with no time cannot be judged for staleness.
fn state(body: &str, login: &str, seen: Option<Timestamp>) -> Option<Result<BotState, Error>> {
    let (_, after) = body.split_once(STATE_MARKER)?;
    let json = after.split_once(" -->").map_or(after, |(json, _)| json);
    let parsed: Result<State, Error> =
        serde_json::from_str(json).map_err(|error| Error::Json(error.to_string()));
    Some(parsed.and_then(|state| {
        let seen_at = seen.ok_or_else(|| Error::Json("the comment has no readable time".into()))?;
        Ok(BotState {
            login: login.to_owned(),
            code: review(state.code_review),
            security: review(state.security_review),
            seen_at,
        })
    }))
}

/// A status other than `completed` is `Running`: an unknown status never satisfies a review.
fn review(raw: Review) -> BotReview {
    BotReview {
        sha: raw.commit_sha,
        status: if raw.status == "completed" {
            BotStatus::Completed
        } else {
            BotStatus::Running
        },
        findings: raw.has_unresolved_findings,
    }
}
