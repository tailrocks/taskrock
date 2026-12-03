//! The default of `[review.independent]`: no `required`. A reviewer that reviewed or was asked on
//! the pull request is waited for on every head, and the wait is bounded by a time GitHub wrote.
//! `required = 0` is the owner's explicit opt-in to advisory bot reviews.

use super::independent::{CODEX, STUCK, ago, done, judged, old, request, state, with};
use super::{State, codes, ready};
use crate::config::{self, Required};
use crate::pr::snapshot::{BotStatus, PullSnapshot};

/// The head of a pull request whose bot attested an older head, first seen by GitHub `seconds`
/// ago.
fn pushed(seconds: i64) -> PullSnapshot {
    let mut snapshot = with(done(CODEX, &old()));
    snapshot.head_since = Some(ago(seconds));
    snapshot
}

#[test]
fn seen_the_default_waits_for_a_reviewer_that_attested_an_older_head() {
    let verdict = judged(&pushed(30), &config::default());
    assert_eq!(
        (codes(&verdict), verdict.state),
        (vec!["bot_review_pending"], State::Waiting)
    );
}

#[test]
fn seen_the_wait_ends_in_a_blocker_after_stuck_after_from_the_time_of_github() {
    let config = config::default();
    let verdict = judged(&pushed(STUCK - 1), &config);
    assert_eq!(codes(&verdict), ["bot_review_pending"]);
    let verdict = judged(&pushed(STUCK), &config);
    assert_eq!(
        (codes(&verdict), verdict.state),
        (vec!["bot_review_stuck"], State::Blocked)
    );
    assert!(verdict.next.starts_with("owner: find out why"));
}

#[test]
fn seen_a_head_without_a_time_of_github_is_missing_review_and_never_a_note() {
    let mut snapshot = pushed(30);
    snapshot.head_since = None;
    let verdict = judged(&snapshot, &config::default());
    assert_eq!(
        (codes(&verdict), verdict.state),
        (vec!["bot_review_missing"], State::Blocked)
    );
}

#[test]
fn seen_an_empty_ledger_has_no_finding() {
    let mut snapshot = ready();
    snapshot.head_since = Some(ago(100 * STUCK));
    assert_eq!(judged(&snapshot, &config::default()).findings, []);
}

#[test]
fn seen_a_request_for_the_head_is_waited_for_and_then_blocks() {
    let config = config::default();
    let mut snapshot = ready();
    snapshot.requests = vec![request(&snapshot.head_sha, CODEX, ago(STUCK - 1))];
    assert_eq!(codes(&judged(&snapshot, &config)), ["bot_review_pending"]);
    snapshot.requests = vec![request(&snapshot.head_sha, CODEX, ago(STUCK))];
    assert_eq!(codes(&judged(&snapshot, &config)), ["bot_review_stuck"]);
}

#[test]
fn seen_an_older_head_request_keeps_the_next_head_waiting() {
    let mut snapshot = ready();
    snapshot.requests = vec![request(&old(), CODEX, ago(STUCK))];
    snapshot.head_since = Some(ago(STUCK - 1));
    assert_eq!(
        codes(&judged(&snapshot, &config::default())),
        ["bot_review_pending"]
    );
    snapshot.head_since = Some(ago(STUCK));
    assert_eq!(
        codes(&judged(&snapshot, &config::default())),
        ["bot_review_stuck"]
    );
}

#[test]
fn previous_request_without_a_review_does_not_claim_a_review_happened() {
    let mut snapshot = ready();
    snapshot.requests = vec![request(&old(), CODEX, ago(STUCK))];
    for mode in [Required::Seen, Required::Count(1), Required::Count(0)] {
        let mut config = config::default();
        config.review.independent.required = mode;
        let verdict = judged(&snapshot, &config);
        assert_eq!(verdict.findings.len(), 1);
        assert!(
            verdict.findings[0]
                .detail
                .contains("earlier review activity")
        );
        assert!(
            !verdict.findings[0]
                .detail
                .contains("reviewed an older head")
        );
    }
}

#[test]
fn seen_a_new_request_restarts_the_wait_for_an_incomplete_state() {
    for status in [BotStatus::Running, BotStatus::Completed] {
        let mut snapshot = with(state(CODEX, &ready().head_sha, status, None, ago(STUCK)));
        snapshot.review_ledger.receipts.clear();
        snapshot.requests = vec![request(&snapshot.head_sha, CODEX, ago(STUCK - 1))];
        assert_eq!(
            codes(&judged(&snapshot, &config::default())),
            ["bot_review_pending"]
        );
        snapshot.requests = vec![request(&snapshot.head_sha, CODEX, ago(STUCK))];
        assert_eq!(
            codes(&judged(&snapshot, &config::default())),
            ["bot_review_stuck"]
        );
    }
}

#[test]
fn seen_a_review_of_the_head_satisfies_and_its_findings_block() {
    let config = config::default();
    let head = ready().head_sha;
    assert_eq!(judged(&with(done(CODEX, &head)), &config).findings, []);
    let found = state(CODEX, &head, BotStatus::Completed, Some(true), ago(60));
    assert_eq!(
        codes(&judged(&with(found), &config)),
        ["bot_review_findings"]
    );
    let running = state(CODEX, &head, BotStatus::Running, None, ago(STUCK));
    assert_eq!(
        codes(&judged(&with(running), &config)),
        ["bot_review_stuck"]
    );
}

#[test]
fn seen_only_an_explicit_required_zero_turns_the_wait_into_a_note() {
    let snapshot = pushed(30);
    let default = config::default();
    assert_eq!(default.review.independent.required, Required::Seen);
    let mut advisory = config::default();
    advisory.review.independent.required = Required::Count(0);
    let waits = judged(&snapshot, &default);
    let note = judged(&snapshot, &advisory);
    assert_eq!(
        (codes(&waits), waits.state),
        (vec!["bot_review_pending"], State::Waiting)
    );
    assert_eq!(
        (codes(&note), note.state),
        (vec!["bot_review_pending"], State::Waiting)
    );
    assert_eq!(
        codes(&judged(&pushed(STUCK), &advisory)),
        ["bot_review_stale"]
    );
}

#[test]
fn seen_an_unlisted_repository_keeps_the_default_when_required_is_explicit() {
    let mut config = config::default();
    config.review.independent.required = Required::Count(0);
    config.review.independent.repos = vec!["other".to_owned()];
    let verdict = judged(&pushed(30), &config);
    assert_eq!(codes(&verdict), ["bot_review_pending"]);
}
