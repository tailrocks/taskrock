mod derive;

use std::collections::{BTreeMap, BTreeSet};

use super::model::{Findings, Item, Kind};

pub(super) use derive::State;

#[derive(Debug, Default)]
struct Links {
    parent: Option<usize>,
    children: Vec<usize>,
    blockers: BTreeSet<usize>,
    blocks: BTreeSet<usize>,
    track: Option<usize>,
    milestone: Option<usize>,
}

#[derive(Debug)]
pub(super) struct Graph<'a> {
    items: &'a [Item],
    links: Vec<Links>,
}

impl<'a> Graph<'a> {
    pub(super) fn new(items: &'a [Item], out: &mut Findings) -> Self {
        let ids: BTreeMap<&str, usize> = items
            .iter()
            .enumerate()
            .map(|(index, item)| (item.key(), index))
            .collect();
        let mut links: Vec<Links> = items
            .iter()
            .map(|item| read_links(item, items, &ids, out))
            .collect();
        for index in 0..links.len() {
            let Some(link) = links.get(index) else {
                continue;
            };
            let blockers = link.blockers.clone();
            if let Some(parent) = link.parent.and_then(|parent| links.get_mut(parent)) {
                parent.children.push(index);
            }
            for blocker in blockers {
                if let Some(link) = links.get_mut(blocker) {
                    link.blocks.insert(index);
                }
            }
        }
        let graph = Self { items, links };
        graph.waves(out);
        graph
    }

    pub(super) fn repo(&self, mut index: usize) -> Option<&'a str> {
        for _ in self.items {
            let item = self.items.get(index)?;
            if let Some(repo) = &item.head.repo {
                return Some(repo);
            }
            index = self.links.get(index)?.parent?;
        }
        None
    }

    pub(super) fn wave(&self, index: usize) -> Option<i64> {
        let item = self.items.get(index)?;
        let milestone = self
            .links
            .get(index)?
            .milestone
            .and_then(|index| self.items.get(index));
        item.head
            .wave
            .or_else(|| milestone.and_then(|item| item.head.wave))
    }

    pub(super) fn edges(&self, index: usize) -> (Vec<&'a str>, Vec<&'a str>) {
        self.links.get(index).map_or_else(
            || (Vec::new(), Vec::new()),
            |link| {
                (
                    self.keys(link.blockers.iter().copied()),
                    self.keys(link.blocks.iter().copied()),
                )
            },
        )
    }

    pub(super) fn keys(&self, ids: impl Iterator<Item = usize>) -> Vec<&'a str> {
        let mut keys: Vec<&str> = ids
            .filter_map(|index| self.items.get(index).map(Item::key))
            .collect();
        keys.sort_unstable();
        keys
    }

    fn waves(&self, out: &mut Findings) {
        for (index, (item, link)) in self.items.iter().zip(&self.links).enumerate() {
            if let Some(wave) = self.wave(index) {
                for &blocker in &link.blockers {
                    if self.wave(blocker).is_some_and(|prior| prior > wave)
                        && let Some(blocker) = self.items.get(blocker)
                    {
                        item.finding(
                            out,
                            "later-wave",
                            format_args!("{} is a prerequisite in a later wave", blocker.key()),
                        );
                    }
                }
            }
        }
    }
}

fn read_links(
    item: &Item,
    items: &[Item],
    ids: &BTreeMap<&str, usize>,
    out: &mut Findings,
) -> Links {
    let head = &item.head;
    let parent = parent(item, items, ids, out);
    let milestone = target(
        item,
        head.milestone.as_deref(),
        Kind::Milestone,
        "milestone",
        items,
        ids,
        out,
    );
    let track = target(
        item,
        head.tracks.as_deref(),
        Kind::Task,
        "tracks",
        items,
        ids,
        out,
    );
    if head.kind == Kind::Milestone && head.milestone.is_some() {
        item.finding(
            out,
            "milestone",
            "a milestone cannot be a member of another milestone",
        );
    }
    if head.tracks.is_some() && head.kind != Kind::Milestone {
        item.finding(out, "tracks", "only a milestone can track a task");
    }
    if track.is_some() && (head.deadline.is_some() || !head.moves.is_empty() || head.seen.is_some())
    {
        item.finding(
            out,
            "tracks-override",
            "a tracked milestone inherits deadline, moves and proof",
        );
    }
    Links {
        parent,
        blockers: blockers(item, ids, milestone, out),
        track,
        milestone,
        ..Links::default()
    }
}

fn blockers(
    item: &Item,
    ids: &BTreeMap<&str, usize>,
    milestone: Option<usize>,
    out: &mut Findings,
) -> BTreeSet<usize> {
    let mut blockers = BTreeSet::new();
    let mut seen = BTreeSet::new();
    for key in &item.head.blocked_by {
        if !seen.insert(key) {
            item.finding(
                out,
                "duplicate-blocker",
                format_args!("repeated prerequisite {key}"),
            );
        } else if key == item.key() {
            item.finding(out, "self-link", "an item cannot block itself");
        } else if let Some(&blocker) = ids.get(key.as_str()) {
            if Some(blocker) == milestone {
                item.finding(
                    out,
                    "milestone-blocker",
                    "a member cannot wait on its own milestone",
                );
            }
            blockers.insert(blocker);
        } else {
            item.finding(
                out,
                "missing-blocker",
                format_args!("unknown prerequisite {key}"),
            );
        }
    }
    blockers
}

fn parent(
    item: &Item,
    items: &[Item],
    ids: &BTreeMap<&str, usize>,
    out: &mut Findings,
) -> Option<usize> {
    let kind = item.head.kind;
    let key = item.head.parent.as_deref();
    if kind == Kind::Project {
        if key.is_some() {
            item.finding(out, "parent", "a project must be a root");
        }
        return None;
    }
    let Some(key) = key else {
        item.finding(out, "parent", "a parent key is required");
        return None;
    };
    if key == item.key() {
        item.finding(out, "self-link", "an item cannot parent itself");
        return None;
    }
    let Some(&index) = ids.get(key) else {
        item.finding(out, "parent", format_args!("unknown parent {key}"));
        return None;
    };
    match items.get(index).map(|parent| parent.head.kind) {
        Some(Kind::Project) => Some(index),
        Some(Kind::Epic) if kind != Kind::Milestone => Some(index),
        _ => {
            item.finding(
                out,
                "parent",
                format_args!("{key} has the wrong parent type"),
            );
            None
        }
    }
}

fn target(
    item: &Item,
    key: Option<&str>,
    kind: Kind,
    rule: &'static str,
    items: &[Item],
    ids: &BTreeMap<&str, usize>,
    out: &mut Findings,
) -> Option<usize> {
    let key = key?;
    if key == item.key() {
        item.finding(
            out,
            "self-link",
            format_args!("{rule} cannot refer to the item itself"),
        );
        return None;
    }
    let index = ids.get(key).copied();
    if index
        .and_then(|index| items.get(index))
        .is_some_and(|item| item.head.kind == kind)
    {
        index
    } else {
        item.finding(out, rule, format_args!("{key} must refer to a {kind:?}"));
        None
    }
}
