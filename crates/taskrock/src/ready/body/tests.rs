//! Tests for the bodies of ready tasks.

use std::collections::{BTreeMap, BTreeSet};

use crate::config::default;
use crate::fields::{ROUTING, Routing};
use crate::github::items::Item;
use crate::link::IssueLink;
use crate::ready::{Report, report};

mod listing;
mod problems;
mod report;

pub(super) fn link(number: u64) -> IssueLink {
    IssueLink {
        owner: "tailrocks".to_owned(),
        repo: "taskrock".to_owned(),
        number,
    }
}

pub(super) fn numbered(number: u64) -> Item {
    Item {
        link: link(number),
        ..item("Task")
    }
}

pub(super) fn listed<'a>(items: &[&'a Item], bodies: &BTreeMap<IssueLink, String>) -> Report<'a> {
    let (claimed, stacks) = (BTreeSet::new(), BTreeMap::new());
    report(items, &claimed, bodies, &default(), &stacks)
}

pub(super) fn item(kind: &str) -> Item {
    let mut routing = Routing::default();
    for field in ROUTING {
        routing.set(field, "x");
    }
    Item {
        item_id: 1,
        link: link(1),
        issue_id: 1,
        title: "T1".to_owned(),
        open: true,
        kind: Some(kind.to_owned()),
        children: 0,
        open_blockers: 0,
        blocking: 0,
        status: Some("Todo".to_owned()),
        parent: None,
        milestone: None,
        routing,
    }
}

pub(super) const TASK: &str = "## Outcome\n\nx\n\n## Decisions already made\n\nNone.\n\n## Steps\n\n1. x\n\n## Done when\n\n- [ ] `true` passes.\n\n## Out of scope\n\nNone.\n";
