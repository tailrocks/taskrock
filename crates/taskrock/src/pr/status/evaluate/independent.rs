//! The independent review of the head: which reviewer attested it, and what is still owed.
//!
//! Only an author that GitHub sets, and that the config names, attests a head. A time that a
//! wait starts from is a time that GitHub wrote: the last edit of the state comment, or the
//! creation of the request comment. A timer never turns a missing review into a pass.

use super::Finding;
use crate::config::{Config, Required, Reviewer};
use crate::link::PullLink;
use crate::pr::snapshot::{BotState, BotStatus, PullSnapshot, Timestamp};
use crate::pr::status::code::Code;

/// Where the review of one reviewer is for the head of a pull request.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum HeadReview {
    /// Every review of the head is completed and has no unresolved findings.
    Satisfied,
    /// The reviewer has not started on this head. `requested` is the newest request for it,
    /// `stale` says the reviewer attested an older head.
    Missing {
        requested: Option<Timestamp>,
        stale: bool,
    },
    /// The reviewer started on this head and has not finished since `since`.
    Running { since: Timestamp },
    /// A request or a run has lasted `stuck_after_minutes` since `since`.
    Stuck { since: Timestamp },
    /// The reviewer says the head has unresolved findings.
    Findings,
}

impl HeadReview {
    /// How near to done: the reviews that an owed count picks first.
    const fn rank(self) -> u8 {
        match self {
            Self::Satisfied | Self::Findings => 0,
            Self::Running { .. } => 1,
            Self::Missing {
                requested: Some(_), ..
            } => 2,
            Self::Missing { .. } => 3,
            Self::Stuck { .. } => 4,
        }
    }
}

/// The state of `reviewer` for the head of `snapshot`. Pure: `snapshot.read_at` is the only clock.
pub(crate) fn head_review(
    reviewer: &Reviewer,
    snapshot: &PullSnapshot,
    stuck_after_minutes: u32,
) -> HeadReview {
    let head = &snapshot.head_sha;
    let same = |login: &str| login.eq_ignore_ascii_case(&reviewer.login);
    let stuck = |since| is_stuck(snapshot, since, stuck_after_minutes);
    let latest = snapshot.bot_states.iter().rfind(|state| same(&state.login));
    let receipts = snapshot.review_ledger.receipts.iter().filter(|receipt| {
        same(&receipt.login)
            && receipt.is_receipt
            && receipt
                .head
                .as_deref()
                .is_some_and(|sha| sha.eq_ignore_ascii_case(head))
    });
    let has_receipt = receipts.count() > 0;
    if let Some(state) = latest.filter(|state| on_head(state, head)) {
        let here = [&state.code, &state.security]
            .into_iter()
            .filter(|r| r.sha.eq_ignore_ascii_case(head));
        let here: Vec<_> = here.collect();
        return if here.iter().any(|review| review.findings == Some(true))
            || snapshot.threads.iter().any(|thread| {
                !thread.resolved
                    && thread.first_is_bot
                    && (same(&thread.first_author)
                        || format!("{}[bot]", thread.first_author)
                            .eq_ignore_ascii_case(&reviewer.login))
            }) {
            HeadReview::Findings
        } else if has_receipt
            && here.len() == 2
            && here.iter().all(|r| {
                r.status == BotStatus::Completed
                    && r.findings.is_some()
                    && r.has_any_findings.is_some()
            })
        {
            HeadReview::Satisfied
        } else if stuck(state.seen_at) {
            HeadReview::Stuck {
                since: state.seen_at,
            }
        } else {
            HeadReview::Running {
                since: state.seen_at,
            }
        };
    }
    let requested = (snapshot.requests.iter())
        .filter(|request| same(&request.login) && request.head.eq_ignore_ascii_case(head))
        .map(|request| request.at)
        .max();
    match requested {
        Some(at) if stuck(at) => HeadReview::Stuck { since: at },
        _ => HeadReview::Missing {
            requested,
            stale: latest.is_some()
                || snapshot
                    .review_ledger
                    .bot_comments
                    .iter()
                    .any(|login| same(login))
                || snapshot
                    .review_ledger
                    .receipts
                    .iter()
                    .any(|receipt| same(&receipt.login))
                || snapshot
                    .review_ledger
                    .changes
                    .iter()
                    .any(|change| same(&change.login)),
        },
    }
}

/// Whether `stuck_after_minutes` have passed since `since`, by the clock of GitHub.
fn is_stuck(snapshot: &PullSnapshot, since: Timestamp, stuck_after_minutes: u32) -> bool {
    snapshot.read_at.since(since) >= u64::from(stuck_after_minutes) * 60
}

/// The review that [`Required::Seen`] waits for, or `None` when the reviewer never reviewed or
/// was asked about this pull request. A reviewer that attested an older head is expected to
/// review the new one: the wait starts when GitHub first wrote about the head, so it ends in
/// a blocker and never lasts for ever. Without such a time the review is missing.
fn seen(
    review: HeadReview,
    snapshot: &PullSnapshot,
    stuck_after_minutes: u32,
) -> Option<HeadReview> {
    match review {
        HeadReview::Missing {
            requested: None,
            stale: false,
        } => None,
        HeadReview::Missing {
            requested: None,
            stale: true,
        } => Some(snapshot.head_since.map_or(review, |since| {
            if is_stuck(snapshot, since, stuck_after_minutes) {
                HeadReview::Stuck { since }
            } else {
                HeadReview::Running { since }
            }
        })),
        _ => Some(review),
    }
}

fn on_head(state: &BotState, head: &str) -> bool {
    [&state.code, &state.security]
        .iter()
        .any(|review| review.sha.eq_ignore_ascii_case(head))
}

/// The reviews of every configured reviewer for the head, in the order of the config.
pub(crate) fn head_reviews<'a>(
    snapshot: &PullSnapshot,
    config: &'a Config,
) -> Vec<(&'a Reviewer, HeadReview)> {
    let independent = &config.review.independent;
    (independent.reviewers.iter())
        .map(|reviewer| {
            let review = head_review(reviewer, snapshot, independent.stuck_after_minutes);
            (reviewer, review)
        })
        .collect()
}

/// The findings about the independent review. Findings of a reviewer block in every mode.
/// Without `required` ([`Required::Seen`], the default) a reviewer that reviewed or was asked on
/// this pull request must attest the head: a wait, then a blocker. With `required = 0` the rest
/// is advisory: a wait while a review is in flight, a note when a review is stale or stuck,
/// nothing when the reviewer never reviewed this pull request. With `required = n`, n reviewers
/// must attest the head, and the ones nearest to done owe it.
pub(super) fn judge(
    snapshot: &PullSnapshot,
    config: &Config,
    link: &PullLink,
    out: &mut Vec<Finding>,
) {
    let independent = &config.review.independent;
    let mode = independent.required_in(&link.repo);
    let required = match mode {
        Required::Count(count) => count as usize,
        Required::Seen => 0,
    };
    let mut reviews = head_reviews(snapshot, config);
    let attested = reviews
        .iter()
        .filter(|(_, review)| *review == HeadReview::Satisfied)
        .count();
    let mut owed = required.saturating_sub(attested);
    reviews.sort_by_key(|(_, review)| review.rank());
    let words = Words {
        head: snapshot.head_sha.get(..7).unwrap_or(&snapshot.head_sha),
        url: link.url(),
        snapshot,
        stuck_after: independent.stuck_after_minutes,
    };
    for (reviewer, review) in reviews {
        if tampered(snapshot, reviewer, &independent.trusted_actors) {
            out.push(Finding::new(
                Code::BotReviewTampered,
                format!(
                    "The review records of {} were changed or contradict each other.",
                    reviewer.login
                ),
                "human: investigate the review records before merging",
            ));
            continue;
        }
        let (review, binding) = match review {
            HeadReview::Satisfied => continue,
            HeadReview::Findings => {
                out.push(words.findings(reviewer));
                continue;
            }
            _ if owed > 0 => {
                owed -= 1;
                (review, true)
            }
            _ if mode == Required::Seen => {
                match seen(review, snapshot, independent.stuck_after_minutes) {
                    Some(review) => (review, true),
                    None => continue,
                }
            }
            _ if required == 0 => match seen(review, snapshot, independent.stuck_after_minutes) {
                Some(review) => (review, false),
                None => continue,
            },
            _ => continue,
        };
        // A draft is not reviewed by the bots: its blocker is the draft itself.
        if !snapshot.draft {
            out.extend(words.finding(reviewer, review, binding));
        }
    }
}

fn tampered(snapshot: &PullSnapshot, reviewer: &Reviewer, _trusted: &[String]) -> bool {
    let same = |login: &str| login.eq_ignore_ascii_case(&reviewer.login);
    if snapshot
        .review_ledger
        .changes
        .iter()
        .filter(|change| same(&change.login))
        .any(|change| {
            !change.actor.as_ref().is_some_and(|actor| {
                actor.is_bot
                    && (same(&actor.login)
                        || format!("{}[bot]", actor.login).eq_ignore_ascii_case(&reviewer.login))
            })
        })
    {
        return true;
    }
    let receipts: Vec<_> = snapshot
        .review_ledger
        .receipts
        .iter()
        .filter(|receipt| {
            same(&receipt.login)
                && receipt.is_receipt
                && receipt
                    .head
                    .as_deref()
                    .is_some_and(|head| head.eq_ignore_ascii_case(&snapshot.head_sha))
        })
        .collect();
    if receipts.is_empty() {
        return false;
    }
    let Some(state) = snapshot
        .bot_states
        .iter()
        .rfind(|state| same(&state.login) && on_head(state, &snapshot.head_sha))
    else {
        return true;
    };
    if [&state.code, &state.security].iter().any(|review| {
        review.sha.eq_ignore_ascii_case(&snapshot.head_sha)
            && review.status == BotStatus::Completed
            && (review.findings.is_none() || review.has_any_findings.is_none())
    }) {
        return true;
    }
    let findings = [&state.code, &state.security].iter().any(|review| {
        review.sha.eq_ignore_ascii_case(&snapshot.head_sha) && review.has_any_findings == Some(true)
    });
    findings && receipts.iter().all(|receipt| receipt.inline_comments == 0)
}

/// The texts of the findings of one pull request.
struct Words<'a> {
    head: &'a str,
    url: String,
    snapshot: &'a PullSnapshot,
    stuck_after: u32,
}

impl Words<'_> {
    fn findings(&self, reviewer: &Reviewer) -> Finding {
        Finding::new(
            Code::BotReviewFindings,
            format!(
                "{} reports unresolved findings on {}.",
                reviewer.login, self.head
            ),
            format!(
                "builder: fix what {} reported, then push; the new head is reviewed again",
                reviewer.login
            ),
        )
    }

    /// The finding for a review that is not done. `binding` says the review is required.
    fn finding(&self, reviewer: &Reviewer, review: HeadReview, binding: bool) -> Option<Finding> {
        let (login, head) = (&reviewer.login, self.head);
        let minutes = |since: Timestamp| self.snapshot.read_at.since(since) / 60;
        match review {
            HeadReview::Satisfied | HeadReview::Findings => None,
            HeadReview::Running { .. }
            | HeadReview::Missing {
                requested: Some(_), ..
            } => Some(Finding::new(
                Code::BotReviewPending,
                format!("{login} has not finished the review of {head}."),
                format!("wait for {login} to review {head}"),
            )),
            HeadReview::Missing { stale, .. } => {
                let older = if stale {
                    " It reviewed an older head."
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
                            format!("{login} has not reviewed {head}; it reviewed an older head. Its review is advisory."),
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
                        format!("owner: find out why {login} does not finish{again}"),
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
