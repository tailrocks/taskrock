use std::collections::BTreeMap;

use serde::Serialize;

use super::super::history::History;
use super::super::model::{
    Confidence, Finding, Handle, Item, Kind, Move, Plan, Seen, Source, Status,
};
use super::super::schema::Change;
use super::super::time::Timestamp;
use super::{Counts, Derived, Report};

#[derive(Serialize)]
pub(super) struct View<'a> {
    schema_version: u32,
    complete: bool,
    evaluated_at_unix_seconds: i128,
    evaluated_at_subsec_nanos: i128,
    history: History,
    plan: Option<PlanView<'a>>,
    items: Vec<ItemView<'a>>,
    counts: &'a Counts,
    findings: &'a [Finding],
}

#[derive(Serialize)]
struct PlanView<'a> {
    version: u32,
    id: &'a str,
    zone: &'a str,
    cutoff: Option<&'a Timestamp>,
    last_success: Option<&'a Timestamp>,
    body: &'a str,
    source: Source,
}

#[derive(Serialize)]
#[serde(rename_all = "kebab-case")]
enum Evidence {
    Legacy,
    Witnessed,
}

impl Evidence {
    fn classify(seen: &Seen) -> Self {
        if seen.by.is_legacy_unknown() {
            Self::Legacy
        } else {
            Self::Witnessed
        }
    }
}

#[derive(Serialize)]
struct ItemView<'a> {
    id: Option<String>,
    key: &'a str,
    #[serde(rename = "type")]
    kind: Kind,
    title: &'a str,
    source: &'a Source,
    parent: Option<&'a str>,
    milestone: Option<&'a str>,
    tracks: Option<&'a str>,
    repo: Option<&'a str>,
    repos: &'a [String],
    owners: &'a [Handle],
    routing: BTreeMap<String, &'a str>,
    declared_status: Option<Status>,
    status: Status,
    confidence: Confidence,
    wave: Option<i64>,
    deadline: Option<&'a Timestamp>,
    moves: &'a [Move],
    tracking_moves: &'a [Move],
    seen: Option<&'a Seen>,
    evidence: Option<Evidence>,
    started_at: Option<&'a Timestamp>,
    hold: Option<&'a str>,
    blocked_by: &'a [String],
    blocks: &'a [String],
    waiting_on: &'a [String],
    late: bool,
    engines: BTreeMap<&'a str, serde_json::Value>,
    unsupported_engines: Vec<&'a str>,
    body: &'a str,
    schemas: &'a [Change],
}

pub(super) fn view(report: &Report) -> View<'_> {
    let plan = report.plan.as_ref().map(|plan| PlanView {
        version: plan.head.version,
        id: &plan.head.id,
        zone: &plan.head.zone,
        cutoff: plan.head.cutoff.as_ref(),
        last_success: plan.head.last_success.as_ref(),
        body: &plan.body,
        source: Source::new("PLAN.md", 1),
    });
    let items = report
        .items
        .iter()
        .zip(&report.derived)
        .map(|(item, derived)| item_view(item, derived, &report.items, report.plan.as_ref()))
        .collect();
    View {
        schema_version: 2,
        complete: report.complete,
        evaluated_at_unix_seconds: report.evaluated_at.div_euclid(1_000_000_000),
        evaluated_at_subsec_nanos: report.evaluated_at.rem_euclid(1_000_000_000),
        history: report.history,
        plan,
        items,
        counts: &report.counts,
        findings: &report.findings,
    }
}

fn item_view<'a>(
    item: &'a Item,
    derived: &'a Derived,
    items: &'a [Item],
    plan: Option<&Plan>,
) -> ItemView<'a> {
    let head = &item.head;
    let effective = derived.state.effective_head(item, items);
    ItemView {
        id: plan.map(|plan| format!("{}/{}", plan.head.id, item.key())),
        key: item.key(),
        kind: head.kind,
        title: &head.title,
        source: &item.source,
        parent: head.parent.as_deref(),
        milestone: head.milestone.as_deref(),
        tracks: head.tracks.as_deref(),
        repo: derived.repo.as_deref(),
        repos: &head.repos,
        owners: &head.owners,
        routing: head.routing(),
        declared_status: head.status,
        status: derived.state.status,
        confidence: head.confidence,
        wave: derived.wave,
        deadline: effective.deadline.as_ref(),
        moves: &effective.moves,
        tracking_moves: if head.tracks.is_some() {
            &head.moves
        } else {
            &[]
        },
        seen: effective.seen.as_ref(),
        evidence: effective.seen.as_ref().map(Evidence::classify),
        started_at: head.started_at.as_ref(),
        hold: head.hold.as_deref(),
        blocked_by: &derived.blocked_by,
        blocks: &derived.blocks,
        waiting_on: &derived.waiting_on,
        late: derived.late,
        engines: head
            .engines
            .iter()
            .map(|(key, value)| (key.as_str(), engine(value)))
            .collect(),
        unsupported_engines: item.unsupported_engines().collect(),
        body: &item.body,
        schemas: &item.schemas,
    }
}

fn engine(value: &toml::Value) -> serde_json::Value {
    use serde_json::Value;
    match value {
        toml::Value::String(value) => Value::String(value.clone()),
        toml::Value::Integer(value) => Value::Number((*value).into()),
        toml::Value::Float(value) => serde_json::Number::from_f64(*value)
            .map_or_else(|| Value::String(value.to_string()), Value::Number),
        toml::Value::Boolean(value) => Value::Bool(*value),
        toml::Value::Datetime(value) => Value::String(value.to_string()),
        toml::Value::Array(values) => Value::Array(values.iter().map(engine).collect()),
        toml::Value::Table(values) => Value::Object(
            values
                .iter()
                .map(|(key, value)| (key.clone(), engine(value)))
                .collect(),
        ),
    }
}
