//! Parse the state and request markers in issue comments.

use serde::Deserialize;

use super::ledger::ReviewActor;
use super::{BotReview, BotState, BotStatus, ReviewRequest, Timestamp};
use crate::error::Error;

const STATE_MARKER: &str = "<!-- codex-review-state:v1 ";
const REQUEST_MARKER: &str = "<!-- taskrock-review-request:v1 ";

#[derive(Debug, Default)]
pub(super) struct Markers {
    pub states: Vec<BotState>,
    pub requests: Vec<ReviewRequest>,
    pub problems: Vec<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Comment {
    pub body: String,
    pub created_at: String,
    pub updated_at: String,
    pub author: Option<ReviewActor>,
    pub last_edited_at: Option<String>,
    pub editor: Option<ReviewActor>,
}

#[derive(Deserialize)]
struct State {
    code_review: Review,
    security_review: Review,
}

#[derive(Deserialize)]
struct Review {
    commit_sha: Option<String>,
    status: Option<String>,
    has_unresolved_findings: Option<bool>,
    has_any_findings: Option<bool>,
}

impl Markers {
    /// Read request markers even when their author has disappeared.
    pub(super) fn request(&mut self, comment: &Comment) {
        if let Some(request) = request(&comment.body, Timestamp::parse(&comment.created_at)) {
            self.requests.push(request);
        }
    }

    pub(super) fn state(&mut self, comment: &Comment, login: &str) {
        let seen = Timestamp::parse(&comment.updated_at);
        match state(&comment.body, login, seen) {
            Some(Ok(state)) => self.states.push(state),
            Some(Err(error)) => self.problems.push(format!(
                "The review state of {login} does not parse: {error}."
            )),
            None => {}
        }
    }
}

/// The hidden line that makes a request findable again: a request is at most once for one
/// head and one login, so the line names both. Anything may post it, because it can only delay
/// a request, never satisfy a review.
#[must_use]
pub fn request_marker(head: &str, login: &str) -> String {
    format!("{REQUEST_MARKER}head={head} login={login} -->")
}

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

/// The review state in a comment body. An unreadable time keeps the state from being trusted.
fn state(body: &str, login: &str, seen: Option<Timestamp>) -> Option<Result<BotState, Error>> {
    let (_, after) = body.split_once(STATE_MARKER)?;
    let (json, _) = after.split_once(" -->")?;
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

/// Only `completed` satisfies a review; failed or unrecognized terminal statuses are blockers.
fn review(raw: Review) -> BotReview {
    BotReview {
        sha: raw.commit_sha.unwrap_or_default(),
        status: match raw.status.as_deref() {
            Some("completed") => BotStatus::Completed,
            Some("running" | "pending") | None => BotStatus::Running,
            Some(_) => BotStatus::Failed,
        },
        findings: raw.has_unresolved_findings,
        has_any_findings: raw.has_any_findings,
    }
}
