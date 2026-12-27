use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};

use super::schema::Change;
use super::time::{Endpoint, Timestamp};

#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord, Serialize)]
pub(super) struct Source {
    pub file: String,
    pub line: usize,
}

impl Source {
    pub(super) fn new(file: &str, line: usize) -> Self {
        Self {
            file: file.to_owned(),
            line,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize)]
#[serde(rename_all = "lowercase")]
pub(super) enum Severity {
    Error,
    Warning,
}

#[derive(Debug, PartialEq, Eq, PartialOrd, Ord, Serialize)]
pub(super) struct Finding {
    pub source: Source,
    pub rule: &'static str,
    pub severity: Severity,
    pub message: String,
}

pub(super) type Findings = Vec<Finding>;

pub(super) fn error(
    out: &mut Findings,
    file: &str,
    line: usize,
    rule: &'static str,
    message: impl std::fmt::Display,
) {
    out.push(Finding {
        source: Source::new(file, line),
        rule,
        severity: Severity::Error,
        message: message.to_string(),
    });
}

#[derive(Clone, Copy)]
pub(super) enum WarningRule {
    HistoryRead,
    TracksStatus,
}

impl WarningRule {
    pub(super) fn as_str(self) -> &'static str {
        match self {
            Self::HistoryRead => "history-read",
            Self::TracksStatus => "tracks-status",
        }
    }
}

pub(super) fn warning(
    out: &mut Findings,
    source: &Source,
    rule: WarningRule,
    message: impl std::fmt::Display,
) {
    out.push(Finding {
        source: source.clone(),
        rule: rule.as_str(),
        severity: Severity::Warning,
        message: message.to_string(),
    });
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct PlanHead {
    pub version: u32,
    pub id: String,
    pub zone: String,
    pub cutoff: Option<Timestamp>,
    pub last_success: Option<Timestamp>,
    #[serde(default)]
    pub retired_keys: Vec<String>,
    #[serde(default)]
    pub configs: BTreeMap<String, String>,
}

#[derive(Debug)]
pub(super) struct Plan {
    pub head: PlanHead,
    pub body: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Deserialize, Serialize)]
pub(super) enum Kind {
    Project,
    Epic,
    Task,
    Milestone,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "kebab-case")]
pub(super) enum Status {
    Planned,
    InWork,
    Blocked,
    Done,
}

#[derive(Debug, Clone, Copy, Deserialize, Serialize)]
#[serde(rename_all = "kebab-case")]
pub(super) enum Confidence {
    OnSchedule,
    AtRisk,
    GoalUnproven,
}

#[derive(Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(try_from = "String", into = "String")]
#[derive(Clone)]
pub(super) struct Handle(String);

impl Handle {
    pub(super) fn is_legacy_unknown(&self) -> bool {
        self.0 == "legacy:unknown"
    }
}

impl TryFrom<String> for Handle {
    type Error = &'static str;

    fn try_from(value: String) -> Result<Self, Self::Error> {
        let valid = value.split_once(':').is_some_and(|(kind, name)| {
            crate::draft::parse::valid_name(kind)
                && !name.is_empty()
                && name
                    .bytes()
                    .all(|byte| byte.is_ascii_alphanumeric() || b"-_.".contains(&byte))
        });
        if valid {
            Ok(Self(value))
        } else {
            Err("expected a typed handle such as person:editor")
        }
    }
}

impl From<Handle> for String {
    fn from(value: Handle) -> Self {
        value.0
    }
}

#[derive(Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Move {
    pub from: Endpoint,
    pub to: Endpoint,
    pub by: Handle,
    pub at: Timestamp,
    pub reason: String,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Seen {
    pub by: Handle,
    pub at: Timestamp,
    pub proof: String,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct ItemHead {
    pub key: toml::Spanned<String>,
    #[serde(rename = "type")]
    pub kind: Kind,
    pub title: String,
    pub status: Option<Status>,
    pub confidence: Confidence,
    pub parent: Option<String>,
    pub milestone: Option<String>,
    pub tracks: Option<String>,
    pub repo: Option<String>,
    #[serde(default)]
    pub repos: Vec<String>,
    #[serde(default)]
    pub owners: Vec<Handle>,
    #[serde(default)]
    pub blocked_by: Vec<String>,
    pub wave: Option<i64>,
    pub deadline: Option<Timestamp>,
    #[serde(default)]
    pub moves: Vec<Move>,
    pub seen: Option<Seen>,
    pub started_at: Option<Timestamp>,
    pub hold: Option<String>,
    pub agent: Option<String>,
    pub runtime: Option<String>,
    pub model: Option<String>,
    pub effort: Option<String>,
    pub review_agent: Option<String>,
    pub review_runtime: Option<String>,
    pub review_model: Option<String>,
    pub review_effort: Option<String>,
    #[serde(default)]
    pub engines: toml::Table,
}

impl ItemHead {
    pub(super) fn routing(&self) -> BTreeMap<String, &str> {
        let values = [
            &self.agent,
            &self.runtime,
            &self.model,
            &self.effort,
            &self.review_agent,
            &self.review_runtime,
            &self.review_model,
            &self.review_effort,
        ];
        crate::fields::ROUTING
            .into_iter()
            .zip(values)
            .filter_map(|(field, value)| {
                value
                    .as_deref()
                    .map(|value| (crate::fields::draft_key(field), value))
            })
            .collect()
    }
}

#[derive(Debug)]
pub(super) struct Item {
    pub head: ItemHead,
    pub source: Source,
    pub body: String,
    pub schemas: Vec<Change>,
}

impl Item {
    pub(super) fn key(&self) -> &str {
        self.head.key.get_ref()
    }

    pub(super) fn unsupported_engines(&self) -> impl Iterator<Item = &str> {
        self.head
            .engines
            .keys()
            .map(String::as_str)
            .filter(|engine| !super::parse::engine::supported(engine))
    }

    pub(super) fn finding(
        &self,
        out: &mut Findings,
        rule: &'static str,
        message: impl std::fmt::Display,
    ) {
        error(out, &self.source.file, self.source.line, rule, message);
    }
}
