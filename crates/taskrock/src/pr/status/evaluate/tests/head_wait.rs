//! The wait for a review that nobody asked for. The connector reviews a new head by itself, so a
//! required review is expected from the first check suite of the head and ends in a blocker.

use super::independent::{CODEX, STUCK, ago, done, judged, needing, old, request, state, with};
use super::{HEAD, State, codes, ready};
use crate::config;
use crate::pr::snapshot::{BotStatus, PullSnapshot, ReviewActor, ReviewChange, ReviewChangeKind};

/// A pull request whose bot summary is for an older head. GitHub first saw the head `seconds`
/// ago.
fn pushed(seconds: i64) -> PullSnapshot {
    let mut snapshot = with(done(CODEX, &old()));
    snapshot.head_since = Some(ago(seconds));
    snapshot
}

#[test]
fn head_wait_a_summary_of_an_older_head_waits_while_the_head_is_young() {
    let verdict = judged(&pushed(STUCK - 1), &needing(1));
    assert_eq!(
        (codes(&verdict), verdict.state),
        (vec!["bot_review_pending"], State::Waiting)
    );
}

#[test]
fn head_wait_ends_in_a_blocker_for_a_person_after_stuck_after() {
    let verdict = judged(&pushed(STUCK), &needing(1));
    assert_eq!(
        (codes(&verdict), verdict.state),
        (vec!["bot_review_stuck"], State::Blocked)
    );
    assert!(
        verdict.next.starts_with(
            "owner: find out why chatgpt-codex-connector[bot] has not reviewed 1234567"
        ),
        "{}",
        verdict.next
    );
}

#[test]
fn head_wait_a_completed_summary_of_the_head_gives_no_finding() {
    let mut snapshot = with(done(CODEX, HEAD));
    snapshot.head_since = Some(ago(100 * STUCK));
    let verdict = judged(&snapshot, &needing(1));
    assert_eq!((verdict.state, verdict.findings), (State::Ready, vec![]));
}

#[test]
fn head_wait_a_reviewer_that_never_posted_is_waited_for_too() {
    let mut snapshot = ready();
    snapshot.head_since = Some(ago(STUCK - 1));
    assert_eq!(
        codes(&judged(&snapshot, &needing(1))),
        ["bot_review_pending"]
    );
    snapshot.head_since = Some(ago(STUCK));
    assert_eq!(codes(&judged(&snapshot, &needing(1))), ["bot_review_stuck"]);
}

#[test]
fn head_wait_a_head_without_a_time_of_github_is_missing_and_never_a_note() {
    let mut snapshot = pushed(30);
    snapshot.head_since = None;
    let verdict = judged(&snapshot, &needing(1));
    assert_eq!(
        (codes(&verdict), verdict.state),
        (vec!["bot_review_missing"], State::Blocked)
    );
}

#[test]
fn head_wait_a_request_for_the_head_starts_its_own_wait() {
    let mut snapshot = ready();
    snapshot.head_since = Some(ago(100 * STUCK));
    snapshot.requests = vec![request(HEAD, CODEX, ago(STUCK - 1))];
    assert_eq!(
        codes(&judged(&snapshot, &needing(1))),
        ["bot_review_pending"]
    );
    snapshot.requests = vec![request(HEAD, CODEX, ago(STUCK))];
    assert_eq!(codes(&judged(&snapshot, &needing(1))), ["bot_review_stuck"]);
}

#[test]
fn head_wait_a_new_request_restarts_the_wait_for_a_running_state() {
    let mut snapshot = with(state(CODEX, HEAD, BotStatus::Running, None, ago(STUCK)));
    snapshot.requests = vec![request(HEAD, CODEX, ago(STUCK - 1))];
    assert_eq!(
        codes(&judged(&snapshot, &needing(1))),
        ["bot_review_pending"]
    );
    snapshot.requests = vec![request(HEAD, CODEX, ago(STUCK))];
    assert_eq!(codes(&judged(&snapshot, &needing(1))), ["bot_review_stuck"]);
}

#[test]
fn head_wait_required_zero_waits_and_then_only_notes() {
    let waits = judged(&pushed(30), &needing(0));
    assert_eq!(
        (codes(&waits), waits.state),
        (vec!["bot_review_pending"], State::Waiting)
    );
    let noted = judged(&pushed(STUCK), &needing(0));
    assert_eq!(
        (codes(&noted), noted.state),
        (vec!["bot_review_stale"], State::Ready)
    );
}

#[test]
fn head_wait_required_zero_expects_nothing_of_a_silent_reviewer() {
    let mut snapshot = ready();
    snapshot.head_since = Some(ago(30));
    assert_eq!(judged(&snapshot, &needing(0)).findings, []);
}

#[test]
fn previous_request_without_a_review_does_not_claim_a_review_happened() {
    let mut snapshot = ready();
    snapshot.requests = vec![request(&old(), CODEX, ago(STUCK))];
    for required in [0, 1] {
        let verdict = judged(&snapshot, &needing(required));
        assert_eq!(verdict.findings.len(), 1);
        let detail = &verdict.findings[0].detail;
        assert!(detail.contains("earlier review activity"), "{detail}");
    }
}

#[test]
fn default_and_unlisted_repositories_judge_no_bot_review() {
    let mut tampered = with(done(CODEX, HEAD));
    tampered.review_ledger.changes = vec![ReviewChange {
        login: CODEX.into(),
        actor: Some(ReviewActor {
            login: "editor".into(),
            is_bot: false,
        }),
        kind: ReviewChangeKind::CommentDeleted,
    }];
    let mut silent = ready();
    silent.head_since = Some(ago(100 * STUCK));
    let found = state(CODEX, HEAD, BotStatus::Completed, Some(true), ago(60));
    let failed = state(CODEX, HEAD, BotStatus::Failed, None, ago(60));
    let snapshots = [silent, pushed(STUCK), with(found), with(failed), tampered];
    let mut unlisted = needing(1);
    unlisted.review.independent.repos = vec!["other".to_owned()];
    for config in [config::default(), unlisted] {
        for snapshot in &snapshots {
            assert_eq!(judged(snapshot, &config).findings, []);
        }
    }
}
