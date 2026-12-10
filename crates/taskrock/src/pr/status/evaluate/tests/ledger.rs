//! Changes to the records of a reviewer.

use super::independent::{CODEX, ago, done, judged, needing, old, state, with};
use super::{HEAD, codes, ready};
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
    for required in [0, 1] {
        let mut snapshot = ready();
        snapshot.review_ledger.changes.push(change(
            ReviewChangeKind::CommentDeleted,
            "editor",
            false,
        ));
        assert_eq!(
            codes(&judged(&snapshot, &needing(required))),
            ["bot_review_tampered"]
        );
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
            ("chatgpt-codex-connector", false, true),
            ("other", true, true),
        ] {
            let mut snapshot = with(done(CODEX, HEAD));
            snapshot
                .review_ledger
                .changes
                .push(change(kind, actor, bot));
            assert_eq!(
                codes(&judged(&snapshot, &needing(1))).contains(&"bot_review_tampered"),
                expected,
                "{kind:?} {actor} {bot}"
            );
        }
    }
}

#[test]
fn dismissed_or_minimized_review_blocks() {
    for kind in [
        ReviewChangeKind::ReviewDismissed,
        ReviewChangeKind::ReviewMinimized,
    ] {
        let mut snapshot = with(done(CODEX, HEAD));
        let mut unnamed = change(kind, "editor", false);
        unnamed.actor = None;
        snapshot.review_ledger.changes.push(unnamed);
        assert_eq!(
            codes(&judged(&snapshot, &needing(1))),
            ["bot_review_tampered"]
        );
    }
}

#[test]
fn state_for_head_is_consistent_when_other_heads_are_mixed_in() {
    let found = || state(CODEX, HEAD, BotStatus::Completed, Some(true), ago(10));
    let mut snapshot = with(done(CODEX, HEAD));
    snapshot.bot_states.push(done(CODEX, &old()));
    assert_eq!(judged(&snapshot, &needing(1)).findings, []);
    let mut earlier = found();
    earlier.seen_at = ago(90);
    snapshot.bot_states.insert(0, earlier);
    assert_eq!(judged(&snapshot, &needing(1)).findings, []);
    snapshot.bot_states.push(found());
    assert_eq!(
        codes(&judged(&snapshot, &needing(1))),
        ["bot_review_findings"]
    );
}
