use serde::de::Visitor;
use serde::{Deserialize, Deserializer};
use std::fmt;

use crate::error::Error;
use crate::pr::snapshot::{BotReview, BotState, BotStatus, Timestamp};

/// The first line of the one comment in which the connector keeps its summary.
const SUMMARY_MARKER: &str = "<!-- codex-pull-request-review-summary -->";
/// The start of the hidden line of that comment that holds the state of its review.
const CODEX_MARKER: &str = "<!-- codex-review-state:v1 ";

#[derive(Deserialize)]
struct State {
    code_review: Review,
    security_review: Review,
}

#[derive(Deserialize)]
struct Review {
    #[serde(default)]
    commit_sha: Field<String>,
    #[serde(default)]
    status: Field<String>,
    has_unresolved_findings: Option<bool>,
    has_any_findings: Option<bool>,
}

#[derive(Default)]
enum Field<T> {
    #[default]
    Missing,
    Null,
    Value(T),
}

impl<'de, T> Deserialize<'de> for Field<T>
where
    T: Deserialize<'de>,
{
    fn deserialize<D>(deserializer: D) -> Result<Self, D::Error>
    where
        D: Deserializer<'de>,
    {
        deserializer.deserialize_option(FieldVisitor(std::marker::PhantomData))
    }
}

struct FieldVisitor<T>(std::marker::PhantomData<T>);

impl<'de, T> Visitor<'de> for FieldVisitor<T>
where
    T: Deserialize<'de>,
{
    type Value = Field<T>;

    fn expecting(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str("a value or null")
    }

    fn visit_none<E>(self) -> Result<Self::Value, E> {
        Ok(Field::Null)
    }

    fn visit_some<D>(self, deserializer: D) -> Result<Self::Value, D::Error>
    where
        D: Deserializer<'de>,
    {
        T::deserialize(deserializer).map(Field::Value)
    }
}

/// The Codex state in a comment body of `login`: `None` when the body is not a summary comment
/// or has no state, so that a comment that only quotes the state line says nothing. An unreadable
/// time keeps the state from being trusted.
pub(in crate::pr::snapshot) fn codex_state(
    body: &str,
    login: &str,
    seen: Option<Timestamp>,
) -> Option<Result<BotState, Error>> {
    let summary = body.strip_prefix(SUMMARY_MARKER)?;
    let (_, after) = summary.split_once(CODEX_MARKER)?;
    let (json, _) = after.split_once(" -->")?;
    let state: Result<State, Error> =
        serde_json::from_str(json).map_err(|error| Error::Json(error.to_string()));
    Some(state.and_then(|state| {
        if matches!(state.code_review.commit_sha, Field::Missing)
            || matches!(state.security_review.commit_sha, Field::Missing)
        {
            return Err(Error::Json("Codex commit SHA is missing".to_owned()));
        }
        if matches!(state.code_review.status, Field::Missing)
            || matches!(state.security_review.status, Field::Missing)
        {
            return Err(Error::Json("Codex review status is missing".to_owned()));
        }
        let seen_at = seen.ok_or_else(|| Error::Json("the comment has no readable time".into()))?;
        Ok(BotState {
            login: login.to_owned(),
            code: review(state.code_review),
            security: review(state.security_review),
            seen_at,
        })
    }))
}

fn review(raw: Review) -> BotReview {
    let status = review_status(&raw.commit_sha, &raw.status);
    BotReview {
        sha: match raw.commit_sha {
            Field::Value(sha) => sha,
            Field::Missing | Field::Null => String::new(),
        },
        status,
        findings: raw.has_unresolved_findings,
        has_any_findings: raw.has_any_findings,
    }
}

/// Only `completed` satisfies a review; failed or unrecognized terminal statuses are blockers.
/// A review with a null commit or status has not ended.
fn review_status(commit_sha: &Field<String>, status: &Field<String>) -> BotStatus {
    if matches!(commit_sha, Field::Null) {
        return BotStatus::Running;
    }
    match status {
        Field::Null | Field::Missing => BotStatus::Running,
        Field::Value(status) => match status.as_str() {
            "completed" => BotStatus::Completed,
            "running" | "pending" => BotStatus::Running,
            _ => BotStatus::Failed,
        },
    }
}

#[cfg(test)]
mod tests;
