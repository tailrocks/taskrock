//! The independent review of the head: which reviewer attested it, and what is still owed.
//!
//! Only an author that GitHub sets, and that the config names, attests a head. A time that a
//! wait starts from is a time that GitHub wrote: the first check suite of the head, the last
//! edit of the state comment, or the creation of the request comment. A timer never turns a
//! missing review into a pass.

use super::Finding;
use crate::config::{Config, Reviewer};
use crate::link::PullLink;
use crate::pr::snapshot::{BotReview, BotState, BotStatus, PullSnapshot, ThreadFact, Timestamp};
use crate::pr::status::code::Code;

mod tampered;
use tampered::tampered;

/// Where the review of one reviewer is for the head of a pull request.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum HeadReview {
    /// Both reviews of the head are completed, neither reports a finding, and no thread of the
    /// reviewer is unresolved.
    Satisfied,
    /// The reviewer has not started on this head. `requested` is the newest request for it,
    /// `stale` says the pull request has earlier review activity.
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
    let requested = snapshot
        .requests
        .iter()
        .filter(|request| same(&request.login) && request.head.eq_ignore_ascii_case(head))
        .map(|request| request.at)
        .max();
    if let Some(state) = state_for_head(snapshot, reviewer) {
        let since = requested.map_or(state.seen_at, |at| at.max(state.seen_at));
        let both = [&state.code, &state.security];
        let on_head = |review: &BotReview| review.sha.eq_ignore_ascii_case(head);
        let threads = || threads_of(snapshot, reviewer);
        // The connector never clears its flag when a thread is resolved, so a thread on the head
        // carries the findings of the head, and the flag counts only without one.
        let flagged = both.iter().any(|r| on_head(r) && reports_findings(r))
            && !threads().any(|thread| {
                let commit = thread.first_commit.as_deref();
                commit.is_some_and(|sha| sha.eq_ignore_ascii_case(head))
            });
        return if flagged || threads().any(|thread| !thread.resolved) {
            HeadReview::Findings
        } else if both
            .iter()
            .all(|r| on_head(r) && r.status == BotStatus::Completed)
        {
            HeadReview::Satisfied
        } else if stuck(since) {
            HeadReview::Stuck { since }
        } else {
            HeadReview::Running { since }
        };
    }
    match requested {
        Some(at) if stuck(at) => HeadReview::Stuck { since: at },
        _ => HeadReview::Missing {
            requested,
            stale: snapshot.bot_states.iter().any(|state| same(&state.login))
                || snapshot.requests.iter().any(|request| same(&request.login))
                || (snapshot.review_ledger.bot_activity.iter()).any(|login| same(login))
                || (snapshot.review_ledger.changes.iter()).any(|change| same(&change.login)),
        },
    }
}

/// Whether `stuck_after_minutes` have passed since `since`, by the clock of GitHub.
fn is_stuck(snapshot: &PullSnapshot, since: Timestamp, stuck_after_minutes: u32) -> bool {
    snapshot.read_at.since(since) >= u64::from(stuck_after_minutes) * 60
}

/// Whether `login`, as GraphQL spells an App without `[bot]`, is the reviewer `of`.
fn is_app(login: &str, of: &str) -> bool {
    login.eq_ignore_ascii_case(of) || format!("{login}[bot]").eq_ignore_ascii_case(of)
}

/// The review threads that the reviewer opened.
fn threads_of<'a>(
    snapshot: &'a PullSnapshot,
    reviewer: &'a Reviewer,
) -> impl Iterator<Item = &'a ThreadFact> {
    let threads = snapshot.threads.iter();
    threads.filter(|t| t.first_is_bot && is_app(&t.first_author, &reviewer.login))
}

/// `has_unresolved_findings` decides. The connector leaves it null on some reviews, and then
/// `has_any_findings` does.
fn reports_findings(review: &BotReview) -> bool {
    let any = review.has_any_findings == Some(true);
    review.findings.unwrap_or(any)
}

/// The connector reviews a new head without being asked, so a review that nobody asked for is
/// expected from the first check suite of the head, and stuck after `stuck_after_minutes`.
/// Without that time it stays missing.
fn since_head(review: HeadReview, snapshot: &PullSnapshot, stuck_after_minutes: u32) -> HeadReview {
    let unasked = matches!(
        review,
        HeadReview::Missing {
            requested: None,
            ..
        }
    );
    match snapshot.head_since.filter(|_| unasked) {
        Some(since) if is_stuck(snapshot, since, stuck_after_minutes) => {
            HeadReview::Stuck { since }
        }
        Some(since) => HeadReview::Running { since },
        None => review,
    }
}

fn on_head(state: &BotState, head: &str) -> bool {
    [&state.code, &state.security]
        .iter()
        .any(|review| review.sha.eq_ignore_ascii_case(head))
}

fn state_for_head<'a>(snapshot: &'a PullSnapshot, reviewer: &Reviewer) -> Option<&'a BotState> {
    snapshot
        .bot_states
        .iter()
        .filter(|state| {
            state.login.eq_ignore_ascii_case(&reviewer.login) && on_head(state, &snapshot.head_sha)
        })
        .max_by_key(|state| state.seen_at)
}

fn failed_on_head(snapshot: &PullSnapshot, reviewer: &Reviewer) -> bool {
    state_for_head(snapshot, reviewer).is_some_and(|state| {
        [&state.code, &state.security].iter().any(|review| {
            review.sha.eq_ignore_ascii_case(&snapshot.head_sha)
                && review.status == BotStatus::Failed
        })
    })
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

/// The findings about the independent review, only where `required` applies
/// (`IndependentReview::required_in`). A changed record, a failed review and findings block
/// whatever the count is. With `required = n`, n reviewers must attest the head, and the ones
/// nearest to done owe it. With `required = 0` the rest is advisory: a wait while a review is
/// expected, a note when it is stale or stuck, nothing when the reviewer never reviewed or was
/// asked on this pull request.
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
    let mut reviews = head_reviews(snapshot, config);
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
        if tampered(snapshot, reviewer) {
            out.push(Finding::new(
                Code::BotReviewTampered,
                format!("The review records of {} were changed.", reviewer.login),
                "human: investigate the review records before merging",
            ));
            continue;
        }
        if failed_on_head(snapshot, reviewer) {
            out.push(Finding::new(
                Code::BotReviewFailed,
                format!(
                    "{} reported a terminal review status for the current head.",
                    reviewer.login
                ),
                "owner: inspect the failed Codex review and decide how to proceed",
            ));
            continue;
        }
        let binding = match review {
            HeadReview::Satisfied => continue,
            HeadReview::Findings => {
                out.push(words.findings(reviewer));
                continue;
            }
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
            let review = since_head(review, snapshot, independent.stuck_after_minutes);
            out.extend(words.finding(reviewer, review, binding));
        }
    }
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
