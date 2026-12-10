//! Parse the state and request markers in issue comments.

use serde::Deserialize;

use super::ledger::ReviewActor;
use super::rest::codex_status::codex_state;
use super::{BotState, ReviewRequest, Timestamp};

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

impl Markers {
    /// Read request markers even when their author has disappeared.
    pub(super) fn request(&mut self, comment: &Comment) {
        if let Some(request) = request(&comment.body, Timestamp::parse(&comment.created_at)) {
            self.requests.push(request);
        }
    }

    pub(super) fn state(&mut self, comment: &Comment, login: &str) {
        let seen = Timestamp::parse(&comment.updated_at);
        match codex_state(&comment.body, login, seen) {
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
