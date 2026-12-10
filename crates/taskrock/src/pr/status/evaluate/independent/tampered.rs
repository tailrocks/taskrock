//! Changes to the records of a reviewer that its own App did not make: an edit, a deletion, a
//! dismissal or a minimisation.

use crate::config::Reviewer;
use crate::pr::snapshot::PullSnapshot;

pub(super) fn tampered(snapshot: &PullSnapshot, reviewer: &Reviewer) -> bool {
    let changes = snapshot.review_ledger.changes.iter();
    changes
        .filter(|change| change.login.eq_ignore_ascii_case(&reviewer.login))
        .any(|change| {
            !change
                .actor
                .as_ref()
                .is_some_and(|actor| actor.is_bot && super::is_app(&actor.login, &reviewer.login))
        })
}
