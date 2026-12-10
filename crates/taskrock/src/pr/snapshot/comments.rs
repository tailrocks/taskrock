//! Parse the state and request markers in issue comments.

use serde::Deserialize;

use super::ledger::{Edit, Page, ReviewActor};
use super::rest::codex_status::codex_state;
use super::{BotState, ReviewRequest, Timestamp, UnreadableState};
use crate::config::Reviewer;

const REQUEST_MARKER: &str = "<!-- taskrock-review-request:v1 ";

#[derive(Debug, Default)]
pub(super) struct Markers {
    pub states: Vec<BotState>,
    pub requests: Vec<ReviewRequest>,
    pub unreadable: Vec<UnreadableState>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Comment {
    pub id: String,
    pub body: String,
    pub created_at: String,
    pub updated_at: String,
    pub author: Option<ReviewActor>,
    pub last_edited_at: Option<String>,
    pub editor: Option<ReviewActor>,
    pub user_content_edits: Page<Edit>,
}

impl Markers {
    /// Read request markers even when their author has disappeared. A request is dated by its
    /// last edit: a marker that was added to an old comment was not asked for back then.
    pub(super) fn request(&mut self, comment: &Comment) {
        let at = comment.last_edited_at.as_ref();
        let at = Timestamp::parse(at.unwrap_or(&comment.created_at));
        if let Some(request) = request(&comment.body, at) {
            self.requests.push(request);
        }
    }

    /// Read the state in a comment of `login`. Only a configured reviewer can have one.
    pub(super) fn state(&mut self, comment: &Comment, login: &str, reviewers: &[Reviewer]) {
        if !reviewers
            .iter()
            .any(|reviewer| reviewer.login.eq_ignore_ascii_case(login))
        {
            return;
        }
        let seen = Timestamp::parse(&comment.updated_at);
        match codex_state(&comment.body, login, seen) {
            Some(Ok(state)) => self.states.push(state),
            Some(Err(error)) => self.unreadable.push(UnreadableState {
                login: login.to_owned(),
                error: error.to_string(),
            }),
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
