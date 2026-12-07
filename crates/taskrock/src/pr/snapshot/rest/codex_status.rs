use serde::de::Visitor;
use serde::{Deserialize, Deserializer};
use std::fmt;

use super::super::CodexFact;
use crate::error::Error;

/// The bot that posts the state of its review as a hidden comment.
const CODEX_BOT: &str = "chatgpt-codex-connector[bot]";
const CODEX_MARKER: &str = "<!-- codex-review-state:v1 ";

#[derive(Deserialize)]
struct State {
    code_review: Review,
    security_review: Review,
}

#[derive(Deserialize)]
struct Review {
    commit_sha: String,
    #[serde(default)]
    status: ReviewStatus,
}

#[derive(Default)]
enum ReviewStatus {
    #[default]
    Missing,
    Null,
    Value(String),
}

impl<'de> Deserialize<'de> for ReviewStatus {
    fn deserialize<D>(deserializer: D) -> Result<Self, D::Error>
    where
        D: Deserializer<'de>,
    {
        deserializer.deserialize_option(ReviewStatusVisitor)
    }
}

struct ReviewStatusVisitor;

impl<'de> Visitor<'de> for ReviewStatusVisitor {
    type Value = ReviewStatus;

    fn expecting(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str("a string or null review status")
    }

    fn visit_none<E>(self) -> Result<Self::Value, E> {
        Ok(ReviewStatus::Null)
    }

    fn visit_some<D>(self, deserializer: D) -> Result<Self::Value, D::Error>
    where
        D: Deserializer<'de>,
    {
        String::deserialize(deserializer).map(ReviewStatus::Value)
    }
}

pub(super) fn is_bot(login: &str) -> bool {
    login == CODEX_BOT
}

/// The Codex state in a comment body: `None` when it has no state.
pub(super) fn codex_state(body: &str) -> Option<Result<CodexFact, Error>> {
    let (_, after) = body.split_once(CODEX_MARKER)?;
    let json = after.split_once(" -->").map_or(after, |(json, _)| json);
    let state: Result<State, Error> =
        serde_json::from_str(json).map_err(|error| Error::Json(error.to_string()));
    Some(state.and_then(|state| {
        if matches!(state.code_review.status, ReviewStatus::Missing)
            || matches!(state.security_review.status, ReviewStatus::Missing)
        {
            return Err(Error::Json("Codex review status is missing".to_owned()));
        }
        Ok(CodexFact {
            code_sha: state.code_review.commit_sha,
            code_status: review_status(state.code_review.status),
            security_sha: state.security_review.commit_sha,
            security_status: review_status(state.security_review.status),
        })
    }))
}

fn review_status(status: ReviewStatus) -> String {
    match status {
        ReviewStatus::Null | ReviewStatus::Missing => "pending".to_owned(),
        ReviewStatus::Value(status) => status,
    }
}

#[cfg(test)]
mod tests;
