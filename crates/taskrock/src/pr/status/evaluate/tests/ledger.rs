//! Head-bound review receipt and tamper decisions.

use super::independent::{CODEX, ago, done, judged, state, with};
use super::{HEAD, codes, ready};
use crate::config::{self, Required};
use crate::pr::snapshot::{BotStatus, ReviewActor, ReviewChange, ReviewChangeKind};

fn change(kind: ReviewChangeKind, login: &str, is_bot: bool) -> ReviewChange {
    ReviewChange {
        login: CODEX.into(),
        actor: Some(ReviewActor {
            login: login.into(),
            is_bot,
        }),
        kind,
    }
}

#[test]
fn a_non_bot_deletion_blocks_even_when_reviews_are_advisory() {
    for mode in [Required::Seen, Required::Count(0), Required::Count(1)] {
        let mut snapshot = ready();
        snapshot.review_ledger.changes.push(change(
            ReviewChangeKind::CommentDeleted,
            "editor",
            false,
        ));
        let mut config = config::default();
        config.review.independent.required = mode;
        assert_eq!(codes(&judged(&snapshot, &config)), ["bot_review_tampered"]);
    }
}

#[test]
fn only_the_same_bot_may_edit_or_delete_its_records() {
    for kind in [
        ReviewChangeKind::CommentEdited,
        ReviewChangeKind::ReviewEdited,
        ReviewChangeKind::CommentDeleted,
    ] {
        for (actor, bot, expected) in [
            ("chatgpt-codex-connector", true, false),
            ("editor", false, true),
            ("other", true, true),
        ] {
            let mut snapshot = with(done(CODEX, HEAD));
            snapshot
                .review_ledger
                .changes
                .push(change(kind, actor, bot));
            assert_eq!(
                codes(&judged(&snapshot, &config::default())).contains(&"bot_review_tampered"),
                expected
            );
        }
    }
}

#[test]
fn receipt_without_state_or_reported_findings_without_comments_blocks() {
    let mut snapshot = with(done(CODEX, HEAD));
    snapshot.bot_states.clear();
    assert_eq!(
        codes(&judged(&snapshot, &config::default())),
        ["bot_review_tampered"]
    );
    let mut found = state(CODEX, HEAD, BotStatus::Completed, Some(true), ago(10));
    found.code.has_any_findings = Some(true);
    let mut snapshot = with(found);
    snapshot.review_ledger.receipts[0].inline_comments = 0;
    assert_eq!(
        codes(&judged(&snapshot, &config::default())),
        ["bot_review_tampered"]
    );
    snapshot.review_ledger.receipts[0].inline_comments = 1;
    assert_eq!(
        codes(&judged(&snapshot, &config::default())),
        ["bot_review_findings"]
    );
}

#[test]
fn dismissed_or_minimized_review_blocks() {
    for kind in [
        ReviewChangeKind::ReviewDismissed,
        ReviewChangeKind::ReviewMinimized,
    ] {
        let mut snapshot = with(done(CODEX, HEAD));
        snapshot
            .review_ledger
            .changes
            .push(change(kind, "editor", false));
        assert_eq!(
            codes(&judged(&snapshot, &config::default())),
            ["bot_review_tampered"]
        );
    }
}

#[test]
fn state_without_receipt_cannot_satisfy_review() {
    let mut snapshot = with(done(CODEX, HEAD));
    snapshot.review_ledger.receipts.clear();
    assert_eq!(
        codes(&judged(&snapshot, &config::default())),
        ["bot_review_pending"]
    );
}

#[test]
fn completed_review_with_unknown_findings_is_not_valid_state() {
    for missing_any in [false, true] {
        let mut snapshot = with(done(CODEX, HEAD));
        if missing_any {
            snapshot.bot_states[0].code.has_any_findings = None;
        } else {
            snapshot.bot_states[0].code.findings = None;
        }
        assert_eq!(
            codes(&judged(&snapshot, &config::default())),
            ["bot_review_tampered"]
        );
    }
}

#[test]
fn state_for_head_is_consistent_when_other_heads_are_mixed_in() {
    let mut snapshot = with(done(CODEX, HEAD));
    snapshot
        .bot_states
        .push(done(CODEX, &super::independent::old()));
    assert_eq!(
        codes(&judged(&snapshot, &config::default())),
        [] as [&str; 0]
    );
    snapshot.bot_states.insert(
        0,
        state(CODEX, HEAD, BotStatus::Completed, Some(true), ago(90)),
    );
    assert_eq!(
        codes(&judged(&snapshot, &config::default())),
        [] as [&str; 0]
    );
    snapshot.bot_states.push(state(
        CODEX,
        HEAD,
        BotStatus::Completed,
        Some(true),
        ago(10),
    ));
    assert_eq!(
        codes(&judged(&snapshot, &config::default())),
        ["bot_review_findings"]
    );
}

#[test]
fn contradiction_uses_the_same_latest_head_state_as_attestation() {
    let mut older = done(CODEX, HEAD);
    older.code.has_any_findings = Some(true);
    let mut snapshot = with(older);
    snapshot.review_ledger.receipts[0].inline_comments = 0;
    snapshot.bot_states.push(done(CODEX, HEAD));
    snapshot
        .bot_states
        .push(done(CODEX, &super::independent::old()));
    assert_eq!(
        codes(&judged(&snapshot, &config::default())),
        [] as [&str; 0]
    );
    let mut latest = done(CODEX, HEAD);
    latest.code.has_any_findings = Some(true);
    snapshot.bot_states.push(latest);
    assert_eq!(
        codes(&judged(&snapshot, &config::default())),
        ["bot_review_tampered"]
    );
}
