use std::collections::BTreeSet;

use super::baseline::{PriorItem, PriorItems};
use crate::plan::model::{Findings, Item, ItemHead, Move};
use crate::plan::time::{Endpoint, Timestamp};

/// Moves recorded since the baseline, by the milestone or the item that now
/// supplies its date (`chosen`), and by the item that supplied it before (`left`).
pub(super) struct Steps<'a> {
    chosen: Vec<&'a Move>,
    left: Vec<&'a Move>,
}

impl<'a> Steps<'a> {
    pub(super) fn new(
        own: &'a ItemHead,
        source: &'a ItemHead,
        left: Option<&'a ItemHead>,
        prior: &'a PriorItems<'_>,
    ) -> Self {
        Self {
            chosen: recorded(own, prior)
                .chain(recorded(source, prior))
                .collect(),
            left: left.map_or_else(Vec::new, |left| recorded(left, prior).collect()),
        }
    }

    fn lead(&self, from: Option<i128>, to: Option<i128>) -> bool {
        let mut reached = BTreeSet::from([from]);
        while let Some(next) = self.chosen.iter().chain(&self.left).find_map(|step| {
            let next = step.to.nanos();
            (reached.contains(&step.from.nanos()) && !reached.contains(&next)).then_some(next)
        }) {
            reached.insert(next);
        }
        self.chosen
            .iter()
            .any(|step| step.to.nanos() == to && reached.contains(&step.from.nanos()))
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
