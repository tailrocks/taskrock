mod wire;

use std::fmt::Write as _;
use std::path::Path;
use std::time::SystemTime;

use serde::Serialize;

use super::graph::{Graph, State};
use super::model::{Findings, Item, Kind, Plan, Status};
use super::{files, history, time, validate};

#[derive(Debug, Default, Serialize)]
struct Counts {
    items: usize,
    tasks: usize,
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
    validate::items(&mut items, plan.as_ref(), &mut findings);
    let graph = Graph::new(&items, &mut findings);
    validate::repositories(root, plan.as_ref(), &items, &graph, &mut findings);
    let states = graph.states(&mut findings);
    if let Some(plan) = &plan {
        history::check(root, plan, &items, &mut findings);
    }
    let now = time::nanos(now);
    let derived: Vec<_> = items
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
        .collect();
    let counts = counts(&items, &derived);
    findings.sort_unstable();
    findings.dedup();
    Report {
        complete: findings.is_empty(),
        plan,
        items,
        derived,
        counts,
        findings,
    }
}

impl Report {
    pub(super) fn text(&self) -> String {
        if self.complete {
            return format!("OK {} items", self.counts.items);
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
    let mut counts = Counts {
        items: items.len(),
        tasks: items
            .iter()
            .filter(|item| item.head.kind == Kind::Task)
            .count(),
        ..Counts::default()
    };
    for item in derived {
        match item.state.status {
            Status::Planned => counts.planned += 1,
            Status::InWork => counts.in_work += 1,
            Status::Blocked => counts.blocked += 1,
            Status::Done => counts.done += 1,
        }
        counts.late += usize::from(item.late);
    }
    counts
}

fn owned(keys: Vec<&str>) -> Vec<String> {
    keys.into_iter().map(str::to_owned).collect()
}
