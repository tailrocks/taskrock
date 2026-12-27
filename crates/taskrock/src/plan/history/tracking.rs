use std::collections::BTreeSet;

use super::baseline::{PriorItem, PriorItems};
use crate::plan::model::{Findings, Item, ItemHead, Move};
use crate::plan::time::{Endpoint, Timestamp};

/// Moves recorded since the baseline, oldest first. At one instant the date passes
/// from the item that supplied it before, over the milestone, to its new source.
pub(super) struct Steps<'a>(Vec<(Supplier, &'a Move)>);

#[derive(Clone, Copy, PartialEq, Eq)]
enum Supplier {
    Left,
    Chosen,
}

impl<'a> Steps<'a> {
    pub(super) fn new(
        own: &'a ItemHead,
        source: &'a ItemHead,
        left: Option<&'a ItemHead>,
        prior: &'a PriorItems<'_>,
    ) -> Self {
        let mut steps: Vec<_> = left
            .into_iter()
            .map(|left| (Supplier::Left, left))
            .chain([(Supplier::Chosen, own), (Supplier::Chosen, source)])
            .flat_map(|(supplier, head)| recorded(head, prior).map(move |step| (supplier, step)))
            .collect();
        steps.sort_by_key(|(_, step)| step.at.nanos());
        Self(steps)
    }

    fn lead(&self, from: Option<i128>, to: Option<i128>) -> bool {
        let mut reached = BTreeSet::from([from]);
        let (mut arrived, mut last) = (None, None);
        for (supplier, step) in &self.0 {
            let next = step.to.nanos();
            let follows = reached.contains(&step.from.nanos());
            if follows {
                reached.insert(next);
            }
            if *supplier == Supplier::Chosen {
                last = Some(next);
                if follows {
                    arrived = last;
                }
            }
        }
        arrived == Some(to) && last == arrived
    }
}

fn recorded<'a>(after: &'a ItemHead, prior: &'a PriorItems<'_>) -> impl Iterator<Item = &'a Move> {
    let before = prior
        .get(after.key.get_ref())
        .and_then(Option::as_ref)
        .and_then(|before| before.moves.as_deref())
        .unwrap_or_default();
    after
        .moves
        .iter()
        .filter(move |step| before.iter().all(|old| old.at.nanos() != step.at.nanos()))
}

pub(super) fn compare(
    item: &Item,
    after: &ItemHead,
    before: &PriorItem<'_>,
    steps: &Steps<'_>,
    out: &mut Findings,
) {
    let Some(deadline) = before.deadline.as_ref().map(Endpoint::nanos) else {
        return;
    };
    let next = after.deadline.as_ref().map(Timestamp::nanos);
    if next != deadline && !steps.lead(deadline, next) {
        item.finding(
            out,
            "history-move",
            "tracking changed the effective deadline; the milestone needs a move from the previous one to the new one",
        );
    }
}
