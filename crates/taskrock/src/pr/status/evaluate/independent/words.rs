//! The texts of the findings about the independent review.

use super::HeadReview;
use crate::config::Reviewer;
use crate::pr::snapshot::{PullSnapshot, Timestamp};
use crate::pr::status::code::Code;
use crate::pr::status::evaluate::Finding;

/// What the findings of one pull request are written from.
pub(super) struct Words<'a> {
    pub head: &'a str,
    pub url: String,
    pub snapshot: &'a PullSnapshot,
    pub stuck_after: u32,
}

impl Words<'_> {
    /// The finding of a review that blocks whatever the required count is.
    pub(super) fn blocker(&self, reviewer: &Reviewer, review: &HeadReview) -> Option<Finding> {
        let login = &reviewer.login;
        match review {
            HeadReview::Tampered => Some(Finding::new(
                Code::BotReviewTampered,
                format!("The review records of {login} were changed."),
                "human: investigate the review records before merging",
            )),
            HeadReview::Unreadable(why) => Some(Finding::new(
                Code::UnknownState,
                why.clone(),
                format!("owner: look at the review state comments of {login}"),
            )),
            HeadReview::Failed { .. } => Some(Finding::new(
                Code::BotReviewFailed,
                format!("{login} reported a terminal review status for the current head."),
                "owner: inspect the failed Codex review and decide how to proceed",
            )),
            HeadReview::Findings => Some(Finding::new(
                Code::BotReviewFindings,
                format!("{login} reports unresolved findings on {}.", self.head),
                format!(
                    "builder: fix what {login} reported, then push; the new head is reviewed again"
                ),
            )),
            _ => None,
        }
    }

    /// The finding for a review that is not done. `binding` says the review is required.
    pub(super) fn finding(
        &self,
        reviewer: &Reviewer,
        review: &HeadReview,
        binding: bool,
    ) -> Option<Finding> {
        let (login, head) = (&reviewer.login, self.head);
        let minutes = |since: Timestamp| self.snapshot.read_at.since(since) / 60;
        match *review {
            HeadReview::Tampered
            | HeadReview::Unreadable(_)
            | HeadReview::Failed { .. }
            | HeadReview::Findings
            | HeadReview::Satisfied => None,
            HeadReview::Awaited
            | HeadReview::Running { .. }
            | HeadReview::Missing {
                requested: Some(_), ..
            } => Some(Finding::new(
                Code::BotReviewPending,
                format!("{login} has not finished the review of {head}."),
                format!("wait for {login} to review {head}"),
            )),
            HeadReview::Missing { stale, .. } => {
                let older = if stale {
                    " There was earlier review activity on this pull request."
                } else {
                    ""
                };
                if binding {
                    let next = reviewer.request.as_ref().map_or_else(
                        || format!("wait for {login} to review {head}; it cannot be asked"),
                        |_| format!("taskrock pr request-review {}", self.url),
                    );
                    Some(Finding::new(
                        Code::BotReviewMissing,
                        format!("{login} has not reviewed {head}.{older}"),
                        next,
                    ))
                } else {
                    stale.then(|| {
                        Finding::new(
                            Code::BotReviewStale,
                            format!("{login} has not reviewed {head}; there was earlier review activity on this pull request. Its review is advisory."),
                            "none: the review of this reviewer is not required",
                        )
                    })
                }
            }
            HeadReview::Stuck { since } => {
                let detail = format!(
                    "{login} has not reviewed {head} {} minutes after the head appeared, the review started or it was asked for ({} allowed).",
                    minutes(since),
                    self.stuck_after
                );
                Some(if binding {
                    let again = reviewer.request.as_ref().map_or_else(String::new, |_| {
                        format!("; then taskrock pr request-review {} --again", self.url)
                    });
                    Finding::new(
                        Code::BotReviewStuck,
                        detail,
                        format!("owner: find out why {login} has not reviewed {head}{again}"),
                    )
                } else {
                    Finding::new(
                        Code::BotReviewStale,
                        format!("{detail} Its review is advisory."),
                        "none: the review of this reviewer is not required",
                    )
                })
            }
        }
    }
}
