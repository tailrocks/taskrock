mod wire;

use std::collections::BTreeMap;
use std::fmt::Write as _;
use std::path::Path;
use std::time::SystemTime;

use serde::Serialize;

use super::graph::{Graph, State};
use super::history::History;
use super::model::{Findings, Item, Kind, Plan, Status};
use super::{files, history, time, validate};

#[derive(Debug, Default, Serialize)]
struct Counts {
    tasks: usize,
    #[serde(flatten)]
    status: StatusCounts,
    by_type: BTreeMap<Kind, StatusCounts>,
}

#[derive(Debug, Default, Serialize)]
struct StatusCounts {
    items: usize,
    planned: usize,
    in_work: usize,
    blocked: usize,
    done: usize,
    late: usize,
}

#[derive(Debug)]
struct Derived {
    state: State,
    repo: Option<String>,
    wave: Option<i64>,
    blocked_by: Vec<String>,
    blocks: Vec<String>,
    waiting_on: Vec<String>,
    late: bool,
}

#[derive(Debug)]
pub(super) struct Report {
    pub complete: bool,
    evaluated_at: i128,
    history: History,
    plan: Option<Plan>,
    items: Vec<Item>,
    derived: Vec<Derived>,
    counts: Counts,
    findings: Findings,
}

pub(super) fn check(root: &Path, now: SystemTime) -> Report {
    let mut findings = Vec::new();
    let (plan, mut items) = files::read(root, &mut findings);
    if let Some(plan) = &plan {
        validate::plan(plan, &mut findings);
    }
    let now = time::nanos(now);
    validate::items(&mut items, plan.as_ref(), now, &mut findings);
    let graph = Graph::new(&items, &mut findings);
    validate::repositories(root, plan.as_ref(), &items, &graph, &mut findings);
    let states = graph.states(&mut findings);
    let history = plan.as_ref().map_or(History::Unavailable, |plan| {
        history::check(root, plan, &items, &mut findings)
    });
    let derived = derive_items(&items, &graph, states, now);
    let counts = counts(&items, &derived);
    findings.sort_unstable();
    findings.dedup();
    Report {
        complete: findings.is_empty(),
        evaluated_at: now,
        history,
        plan,
        items,
        derived,
        counts,
        findings,
    }
}

fn derive_items(items: &[Item], graph: &Graph<'_>, states: Vec<State>, now: i128) -> Vec<Derived> {
    items
        .iter()
        .zip(states)
        .enumerate()
        .map(|(index, (item, state))| {
            let head = state
                .tracked
                .and_then(|index| items.get(index))
                .map_or(&item.head, |item| &item.head);
            let late = state.status != Status::Done
                && head
                    .deadline
                    .as_ref()
                    .is_some_and(|until| now > until.nanos());
            let (blocked_by, blocks) = graph.edges(index);
            Derived {
                repo: graph.repo(index).map(str::to_owned),
                wave: graph.wave(index),
                blocked_by: owned(blocked_by),
                blocks: owned(blocks),
                waiting_on: owned(graph.keys(state.waits.iter().copied())),
                state,
                late,
            }
        })
        .collect()
}

impl Report {
    pub(super) fn text(&self) -> String {
        if self.complete {
            return format!("OK {} items", self.counts.status.items);
        }
        let mut text = String::new();
        for finding in &self.findings {
            if !text.is_empty() {
                text.push('\n');
            }
            let _written = write!(
                text,
                "{}:{} [{}] {}",
                finding.source.file, finding.source.line, finding.rule, finding.message
            );
        }
        text
    }

    pub(super) fn json(&self) -> Result<String, serde_json::Error> {
        serde_json::to_string_pretty(&wire::view(self))
    }
}

fn counts(items: &[Item], derived: &[Derived]) -> Counts {
    let mut counts = Counts::default();
    for kind in [Kind::Project, Kind::Epic, Kind::Task, Kind::Milestone] {
        counts.by_type.insert(kind, StatusCounts::default());
    }
    for (item, derived) in items.iter().zip(derived) {
        counts.status.add(derived);
        counts
            .by_type
            .entry(item.head.kind)
            .or_default()
            .add(derived);
        counts.tasks += usize::from(item.head.kind == Kind::Task);
    }
    counts
}

impl StatusCounts {
    fn add(&mut self, item: &Derived) {
        self.items += 1;
        match item.state.status {
            Status::Planned => self.planned += 1,
            Status::InWork => self.in_work += 1,
            Status::Blocked => self.blocked += 1,
            Status::Done => self.done += 1,
        }
        self.late += usize::from(item.late);
    }
}

fn owned(keys: Vec<&str>) -> Vec<String> {
    keys.into_iter().map(str::to_owned).collect()
}
