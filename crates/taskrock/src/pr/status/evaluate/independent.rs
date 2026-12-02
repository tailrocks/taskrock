//! The independent review of the head: which reviewer attested it, and what is still owed.
//!
//! Only an author that GitHub sets, and that the config names, attests a head. A time that a
//! wait starts from is a time that GitHub wrote: the last edit of the state comment, or the
//! creation of the request comment. A timer never turns a missing review into a pass.

use super::Finding;
use crate::config::{Config, Reviewer};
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
    let stuck =
        |since: Timestamp| snapshot.read_at.since(since) >= u64::from(stuck_after_minutes) * 60;
    let latest = snapshot.bot_states.iter().rfind(|state| same(&state.login));
    if let Some(state) = latest.filter(|state| on_head(state, head)) {
        let here = [&state.code, &state.security]
            .into_iter()
            .filter(|r| r.sha.eq_ignore_ascii_case(head));
        let here: Vec<_> = here.collect();
        return if here.iter().any(|review| review.findings == Some(true)) {
            HeadReview::Findings
        } else if here.len() == 2 && here.iter().all(|r| r.status == BotStatus::Completed) {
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
            stale: latest.is_some(),
        },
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
/// Where `required` is 0 the rest is advisory: a wait while a review is in flight, a note when
/// a review is stale or stuck, nothing when the reviewer never reviewed this pull request.
/// Where `required` is n, n reviewers must attest the head, and the ones nearest to done owe it.
pub(super) fn judge(
    snapshot: &PullSnapshot,
    config: &Config,
    link: &PullLink,
    out: &mut Vec<Finding>,
) {
    let independent = &config.review.independent;
    let required = independent.required_in(&link.repo) as usize;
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
            _ if required == 0 => false,
            _ => continue,
        };
        // A draft is not reviewed by the bots: its blocker is the draft itself.
        if !snapshot.draft {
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
                    "{login} has not reviewed {head} {} minutes after the review started or was asked for ({} allowed).",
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
