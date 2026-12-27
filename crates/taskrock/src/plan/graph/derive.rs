use std::collections::BTreeSet;

use super::{Graph, Links};
use crate::plan::model::{Findings, Item, ItemHead, Status, WarningRule, warning};

#[derive(Debug)]
pub(in crate::plan) struct State {
    pub status: Status,
    pub waits: BTreeSet<usize>,
    pub tracked: Option<usize>,
}

impl State {
    pub(in crate::plan) fn effective_head<'a>(
        &self,
        item: &'a Item,
        items: &'a [Item],
    ) -> &'a ItemHead {
        self.tracked
            .and_then(|index| items.get(index))
            .map_or(&item.head, |task| &task.head)
    }

    fn from_item(item: &Item) -> Self {
        let status = match item.head.status {
            None | Some(Status::Planned | Status::Blocked) if item.head.started_at.is_some() => {
                Status::InWork
            }
            None | Some(Status::Blocked) => Status::Planned,
            Some(status) => status,
        };
        Self {
            status,
            waits: BTreeSet::new(),
            tracked: None,
        }
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Visit {
    New,
    Active,
    Finished,
}

impl Graph<'_> {
    pub(in crate::plan) fn states(&self, out: &mut Findings) -> Vec<State> {
        let mut states: Vec<State> = self.items.iter().map(State::from_item).collect();
        let order = self.order(out);
        for index in order {
            let Some((item, link)) = self.items.get(index).zip(self.links.get(index)) else {
                continue;
            };
            let state = state(item, link, &states, out);
            if let Some(slot) = states.get_mut(index) {
                *slot = state;
            }
        }
        states
    }

    fn order(&self, out: &mut Findings) -> Vec<usize> {
        let mut visits = vec![Visit::New; self.links.len()];
        let mut order = Vec::new();
        for (index, link) in self.links.iter().enumerate() {
            if visits.get(index) != Some(&Visit::New) {
                continue;
            }
            if let Some(visit) = visits.get_mut(index) {
                *visit = Visit::Active;
            }
            let mut stack = vec![(index, dependencies(link).into_iter())];
            while let Some((node, deps)) = stack.last_mut() {
                if let Some(next) = deps.next() {
                    self.visit(*node, next, &mut visits, &mut stack, out);
                } else {
                    if let Some(visit) = visits.get_mut(*node) {
                        *visit = Visit::Finished;
                    }
                    order.push(*node);
                    drop(stack.pop());
                }
            }
        }
        order
    }

    fn visit(
        &self,
        node: usize,
        next: usize,
        visits: &mut [Visit],
        stack: &mut Vec<(usize, std::vec::IntoIter<usize>)>,
        out: &mut Findings,
    ) {
        match visits.get(next) {
            Some(Visit::New) => {
                if let Some(visit) = visits.get_mut(next) {
                    *visit = Visit::Active;
                }
                if let Some(link) = self.links.get(next) {
                    stack.push((next, dependencies(link).into_iter()));
                }
            }
            Some(Visit::Active) => {
                if let Some((item, prerequisite)) = self.items.get(node).zip(self.items.get(next)) {
                    let cycle = stack
                        .iter()
                        .skip_while(|(index, _)| *index != next)
                        .filter_map(|(index, _)| self.items.get(*index).map(Item::key))
                        .chain(std::iter::once(prerequisite.key()))
                        .collect::<Vec<_>>()
                        .join(" -> ");
                    item.finding(out, "dependency-cycle", cycle);
                }
            }
            _ => {}
        }
    }
}

fn dependencies(link: &Links) -> Vec<usize> {
    link.blockers
        .iter()
        .chain(&link.children)
        .copied()
        .chain(link.track)
        .collect()
}

fn state(item: &Item, link: &Links, states: &[State], out: &mut Findings) -> State {
    let mut state = State::from_item(item);
    let unfinished = |index: usize| {
        states
            .get(index)
            .is_none_or(|state| state.status != Status::Done)
    };
    state.waits.extend(
        link.blockers
            .iter()
            .copied()
            .filter(|&index| unfinished(index)),
    );
    if let Some((index, tracked)) = link
        .track
        .and_then(|index| states.get(index).map(|tracked| (index, tracked)))
    {
        state.tracked = Some(index);
        state.status = tracked.status;
        state.waits.extend(&tracked.waits);
    }
    if item.head.status == Some(Status::Blocked)
        && item.head.blocked_by.is_empty()
        && item.head.hold.is_none()
        && state.tracked.is_none()
    {
        item.finding(
            out,
            "blocked-status",
            "blocked requires a hold, a prerequisite or a tracked task",
        );
    }
    let open_children = link.children.iter().any(|&index| unfinished(index));
    if state.status == Status::Done
        && (open_children || !state.waits.is_empty() || item.head.hold.is_some())
    {
        item.finding(
            out,
            "done-prerequisite",
            "done requires its children and prerequisites to be done and no active hold",
        );
        state.status = Status::InWork;
    }
    if !state.waits.is_empty() || item.head.hold.is_some() {
        state.status = Status::Blocked;
    }
    if item.head.status == Some(Status::Blocked)
        && state.tracked.is_some()
        && state.status != Status::Blocked
    {
        warning(
            out,
            &item.source,
            WarningRule::TracksStatus,
            "the declared blocked status is not used; the milestone inherits its tracked task's status",
        );
    }
    state
}
