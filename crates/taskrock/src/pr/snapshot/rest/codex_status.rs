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
    #[serde(default)]
    commit_sha: Field<String>,
    #[serde(default)]
    status: Field<String>,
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
        Ok(CodexFact {
            code_sha: field_string(&state.code_review.commit_sha),
            code_status: review_status(&state.code_review.commit_sha, state.code_review.status),
            security_sha: field_string(&state.security_review.commit_sha),
            security_status: review_status(
                &state.security_review.commit_sha,
                state.security_review.status,
            ),
        })
    }))
}

fn field_string(field: &Field<String>) -> String {
    match field {
        Field::Value(value) => value.clone(),
        Field::Missing | Field::Null => String::new(),
    }
}

fn review_status(commit_sha: &Field<String>, status: Field<String>) -> String {
    if matches!(commit_sha, Field::Null) {
        return "pending".to_owned();
    }
    match status {
        Field::Null | Field::Missing => "pending".to_owned(),
        Field::Value(status) => status,
    }
}

#[cfg(test)]
mod tests;
