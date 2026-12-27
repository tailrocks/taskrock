mod repos;

use std::collections::BTreeSet;
use std::path::Path;

use pulldown_cmark::{Event, Options, Parser, TagEnd};

use super::graph::Graph;
use super::model::{Findings, Item, Plan, Status, error};
use super::time::Timestamp;
use crate::draft::parse::valid_name;

pub(super) fn plan(plan: &Plan, out: &mut Findings) {
    let head = &plan.head;
    if head.version != 1 {
        error(
            out,
            "PLAN.md",
            1,
            "version",
            "only plan version 1 is supported",
        );
    }
    if !valid_name(&head.id) {
        error(
            out,
            "PLAN.md",
            1,
            "plan-id",
            "use only ASCII letters, digits and hyphens in the plan ID",
        );
    }
    if !include_str!("zones.txt")
        .lines()
        .skip(1)
        .any(|zone| zone == head.zone)
    {
        error(out, "PLAN.md", 1, "zone", "expected an IANA time zone");
    }
    if plan.body.trim().is_empty() {
        error(
            out,
            "PLAN.md",
            1,
            "plan-body",
            "introduce the plan after its front matter",
        );
    }
    let mut retired = BTreeSet::new();
    for key in &head.retired_keys {
        if !valid_name(key) || !retired.insert(key) {
            error(
                out,
                "PLAN.md",
                1,
                "retired-key",
                format_args!("invalid or repeated retired key {key}"),
            );
        }
    }
}

pub(super) fn items(items: &mut Vec<Item>, plan: Option<&Plan>, out: &mut Findings) {
    let retired: BTreeSet<_> = plan
        .into_iter()
        .flat_map(|plan| &plan.head.retired_keys)
        .collect();
    let mut keys = BTreeSet::new();
    items.retain(|item| {
        if !valid_name(item.key()) {
            item.finding(
                out,
                "key",
                "use only ASCII letters, digits and hyphens in the key",
            );
            return false;
        }
        if !keys.insert(item.key().to_owned()) {
            item.finding(
                out,
                "duplicate-key",
                format_args!("{} has already been defined", item.key()),
            );
            return false;
        }
        if retired.contains(&item.key().to_owned()) {
            item.finding(
                out,
                "retired-key",
                format_args!("{} is retired", item.key()),
            );
        }
        head(item, out);
        true
    });
}

pub(super) fn repositories(
    root: &Path,
    plan: Option<&Plan>,
    items: &[Item],
    graph: &Graph<'_>,
    out: &mut Findings,
) {
    repos::check(root, plan, items, graph, out);
}

fn head(item: &Item, out: &mut Findings) {
    let head = &item.head;
    if head.title.trim().is_empty() {
        item.finding(out, "title", "title must not be empty");
    }
    if head
        .hold
        .as_deref()
        .is_some_and(|hold| hold.trim().is_empty())
    {
        item.finding(out, "hold", "hold must give a reason");
    }
    if (head.status == Status::Done && head.tracks.is_none() && head.seen.is_none())
        || head
            .seen
            .as_ref()
            .is_some_and(|seen| seen.proof.trim().is_empty())
    {
        item.finding(
            out,
            "seen",
            "done requires an observer, time and nonempty evidence for Done when",
        );
    }
    if !done_when(&item.body) {
        item.finding(
            out,
            "done-when",
            "Done when needs a checkbox with a command and an expected result",
        );
    }
    moves(item, out);
}

fn done_when(body: &str) -> bool {
    let Some(section) = crate::format::section(body, "Done when") else {
        return false;
    };
    let mut found = false;
    let mut checkbox = None;
    for event in Parser::new_ext(&section, Options::ENABLE_TASKLISTS) {
        match event {
            Event::TaskListMarker(_) => checkbox = Some((false, false)),
            Event::Code(code) => {
                if let Some((command, _)) = &mut checkbox {
                    *command |= !code.trim().is_empty();
                }
            }
            Event::Text(text) => {
                if let Some((true, expected)) = &mut checkbox {
                    *expected |= text.chars().any(char::is_alphanumeric);
                }
            }
            Event::End(TagEnd::Item) => {
                if let Some((command, expected)) = checkbox.take() {
                    if !command || !expected {
                        return false;
                    }
                    found = true;
                }
            }
            _ => {}
        }
    }
    found
}

fn moves(item: &Item, out: &mut Findings) {
    let head = &item.head;
    let mut prior: Option<(i128, Option<i128>)> = None;
    for entry in &head.moves {
        let (from, to, at) = (entry.from.nanos(), entry.to.nanos(), entry.at.nanos());
        if entry.reason.trim().is_empty() || from == to {
            item.finding(
                out,
                "move",
                "each move needs a reason and must change the deadline",
            );
        }
        if prior.is_some_and(|(prior_at, prior_to)| prior_at >= at || prior_to != from) {
            item.finding(
                out,
                "move",
                "moves must be oldest first and their deadlines continuous",
            );
        }
        prior = Some((at, to));
    }
    if prior.is_some_and(|(_, to)| to != head.deadline.as_ref().map(Timestamp::nanos)) {
        item.finding(
            out,
            "move-deadline",
            "the last move must end at the current deadline",
        );
    }
}
