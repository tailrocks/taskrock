//! The independent review of the head: which reviewer attested it, and what is still owed.
//!
//! Only an author that GitHub sets, and that the config names, attests a head. A time that a
//! wait starts from is a time that GitHub wrote: the first check suite of the head or the later
//! `ready_for_review` event, the last edit of the state comment, or the last edit of the request
//! comment. A timer never turns a missing review into a pass.

use super::Finding;
use crate::config::Config;
use crate::link::PullLink;
use crate::pr::snapshot::PullSnapshot;

mod head;
mod tampered;
mod words;

pub(crate) use head::{HeadReview, head_reviews};
use words::Words;

/// Whether `login`, as GraphQL spells an App without `[bot]`, is the reviewer `of`.
fn is_app(login: &str, of: &str) -> bool {
    login.eq_ignore_ascii_case(of) || format!("{login}[bot]").eq_ignore_ascii_case(of)
}

/// The findings about the independent review, only where `required` applies
/// (`IndependentReview::required_in`). A changed record, a state that cannot be read, a failed
/// review and findings block whatever the count is. With `required = n`, n reviewers must attest
/// the head, and the ones nearest to done owe it. With `required = 0` the rest is advisory: a
/// wait while a review is expected, a note when it is stale or stuck, nothing when the reviewer
/// never reviewed or was asked on this pull request.
pub(super) fn judge(
    snapshot: &PullSnapshot,
    config: &Config,
    link: &PullLink,
    out: &mut Vec<Finding>,
) {
    let independent = &config.review.independent;
    let Some(required) = independent.required_in(&link.repo) else {
        return;
    };
    let mut reviews = head_reviews(snapshot, config, &link.repo);
    let attested = reviews
        .iter()
        .filter(|(_, review)| *review == HeadReview::Satisfied)
        .count();
    let mut owed = (required as usize).saturating_sub(attested);
    reviews.sort_by_key(|(_, review)| review.rank());
    let words = Words {
        head: snapshot.head_sha.get(..7).unwrap_or(&snapshot.head_sha),
        url: link.url(),
        snapshot,
        stuck_after: independent.stuck_after_minutes,
    };
    for (reviewer, review) in reviews {
        if let Some(blocker) = words.blocker(reviewer, &review) {
            out.push(blocker);
            continue;
        }
        let binding = match review {
            HeadReview::Satisfied => continue,
            _ if owed > 0 => {
                owed -= 1;
                true
            }
            HeadReview::Missing {
                requested: None,
                stale: false,
            } => continue,
            _ if required == 0 => false,
            _ => continue,
        };
        // A draft is not reviewed by the bots: its blocker is the draft itself.
        if !snapshot.draft {
            out.extend(words.finding(reviewer, &review, binding));
        }
    }
}
