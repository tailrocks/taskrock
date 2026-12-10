//! Where the review of each configured reviewer is for the head. `pr status` and
//! `pr request-review` both read this answer.

use super::is_app;
use super::tampered::tampered;
use crate::config::{Config, Reviewer};
use crate::pr::snapshot::{BotReview, BotState, BotStatus, PullSnapshot, ThreadFact, Timestamp};

/// Where the review of one reviewer is for the head of a pull request.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum HeadReview {
    /// Someone other than the reviewer's App changed one of its records.
    Tampered,
    /// Its state comments cannot be read as one state, for this reason.
    Unreadable(String),
    /// A review of the head ended without completing. `asked` is a request for the head that was
    /// made after that and is not stuck yet.
    Failed { asked: Option<Timestamp> },
    /// The reviewer says the head has unresolved findings.
    Findings,
    /// Both reviews of the head are completed, neither reports a finding, and no thread of the
    /// reviewer is unresolved.
    Satisfied,
    /// The reviewer has not started on this head. `requested` is the newest request for it,
    /// `stale` says the pull request has earlier review activity.
    Missing {
        requested: Option<Timestamp>,
        stale: bool,
    },
    /// Nobody asked, and the reviewer has not started, but it reviews a new head by itself and
    /// there is still time for that.
    Awaited,
    /// The reviewer started on this head and has not finished since `since`.
    Running { since: Timestamp },
    /// A head, a request or a run has waited `stuck_after_minutes` since `since`.
    Stuck { since: Timestamp },
}

impl HeadReview {
    /// How near to done: the reviews that an owed count picks first.
    pub(super) const fn rank(&self) -> u8 {
        match self {
            Self::Tampered
            | Self::Unreadable(_)
            | Self::Failed { .. }
            | Self::Findings
            | Self::Satisfied => 0,
            Self::Running { .. } => 1,
            Self::Missing {
                requested: Some(_), ..
            } => 2,
            Self::Missing { .. } | Self::Awaited => 3,
            Self::Stuck { .. } => 4,
        }
    }
}

/// The state of `reviewer` for the head of `snapshot`. Pure: `snapshot.read_at` is the only clock.
fn head_review(
    reviewer: &Reviewer,
    snapshot: &PullSnapshot,
    stuck_after_minutes: u32,
) -> HeadReview {
    if tampered(snapshot, reviewer) {
        return HeadReview::Tampered;
    }
    if let Some(why) = unreadable(snapshot, reviewer) {
        return HeadReview::Unreadable(why);
    }
    let head = &snapshot.head_sha;
    let same = |login: &str| login.eq_ignore_ascii_case(&reviewer.login);
    // No wait for the head starts before the head could be reviewed.
    let from = |at: Timestamp| snapshot.head_since.map_or(at, |head| at.max(head));
    let stuck = |since| is_stuck(snapshot, from(since), stuck_after_minutes);
    let requested = snapshot
        .requests
        .iter()
        .filter(|request| same(&request.login) && request.head.eq_ignore_ascii_case(head))
        .map(|request| request.at)
        .max();
    if let Some(state) = state_for_head(snapshot, reviewer) {
        let since = from(requested.map_or(state.seen_at, |at| at.max(state.seen_at)));
        let both = [&state.code, &state.security];
        let on_head = |review: &BotReview| review.sha.eq_ignore_ascii_case(head);
        if (both.iter()).any(|r| on_head(r) && r.status == BotStatus::Failed) {
            let asked = requested.filter(|at| *at >= state.seen_at && !stuck(*at));
            return HeadReview::Failed { asked };
        }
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
        Some(at) if stuck(at) => HeadReview::Stuck { since: from(at) },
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

/// Why the state comments of the reviewer are not one state: there are several, or the one that
/// there is does not parse.
fn unreadable(snapshot: &PullSnapshot, reviewer: &Reviewer) -> Option<String> {
    let login = &reviewer.login;
    let same = |other: &str| other.eq_ignore_ascii_case(login);
    let states = snapshot.bot_states.iter().filter(|s| same(&s.login));
    let broken: Vec<_> = (snapshot.unreadable_states.iter())
        .filter(|s| same(&s.login))
        .collect();
    let count = states.count() + broken.len();
    if count > 1 {
        return Some(format!(
            "{login} has {count} review state comments, and it keeps one."
        ));
    }
    let broken = broken.first()?;
    Some(format!(
        "The review state of {login} does not parse: {}.",
        broken.error
    ))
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

/// The state of the reviewer, when one of its reviews names the head.
fn state_for_head<'a>(snapshot: &'a PullSnapshot, reviewer: &Reviewer) -> Option<&'a BotState> {
    let on_head = |review: &BotReview| review.sha.eq_ignore_ascii_case(&snapshot.head_sha);
    snapshot.bot_states.iter().find(|state| {
        state.login.eq_ignore_ascii_case(&reviewer.login)
            && (on_head(&state.code) || on_head(&state.security))
    })
}

/// The connector reviews a new head without being asked, so a review that nobody asked for is
/// expected since `PullSnapshot::head_since`, and stuck after `stuck_after_minutes`. Without
/// that time it stays missing.
fn since_head(snapshot: &PullSnapshot, stale: bool, stuck_after_minutes: u32) -> HeadReview {
    match snapshot.head_since {
        Some(since) if is_stuck(snapshot, since, stuck_after_minutes) => {
            HeadReview::Stuck { since }
        }
        Some(_) => HeadReview::Awaited,
        None => HeadReview::Missing {
            requested: None,
            stale,
        },
    }
}

/// The reviews of every configured reviewer for the head of a pull request of `repo`, in the
/// order of the config. A reviewer is expected to review by itself where `required` applies:
/// with `required = 0`, only when it was active on the pull request before.
pub(crate) fn head_reviews<'a>(
    snapshot: &PullSnapshot,
    config: &'a Config,
    repo: &str,
) -> Vec<(&'a Reviewer, HeadReview)> {
    let independent = &config.review.independent;
    let required = independent.required_in(repo);
    let stuck_after = independent.stuck_after_minutes;
    (independent.reviewers.iter())
        .map(|reviewer| {
            let review = match head_review(reviewer, snapshot, stuck_after) {
                HeadReview::Missing {
                    requested: None,
                    stale,
                } if required.is_some_and(|n| n > 0 || stale) => {
                    since_head(snapshot, stale, stuck_after)
                }
                review => review,
            };
            (reviewer, review)
        })
        .collect()
}
