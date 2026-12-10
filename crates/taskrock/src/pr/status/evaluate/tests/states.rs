//! The state comments of a reviewer, and where the wait for a review of the head starts.

use super::independent::{CODEX, STUCK, ago, done, judged, needing, old, request, state, with};
use super::{HEAD, State, codes, ready};
use crate::pr::snapshot::{BotStatus, UnreadableState};

fn broken(login: &str) -> UnreadableState {
    UnreadableState {
        login: login.to_owned(),
        error: "bad JSON".to_owned(),
    }
}

#[test]
fn states_a_second_state_comment_of_a_reviewer_is_a_problem() {
    let mut snapshot = with(done(CODEX, HEAD));
    snapshot.bot_states.push(done(CODEX, &old()));
    for required in [0, 1] {
        let verdict = judged(&snapshot, &needing(required));
        assert_eq!(codes(&verdict), ["unknown_state"]);
        assert!(
            verdict.findings[0]
                .detail
                .contains("2 review state comments")
        );
    }
    let mut snapshot = with(done(CODEX, HEAD));
    snapshot.unreadable_states = vec![broken(CODEX)];
    assert_eq!(codes(&judged(&snapshot, &needing(1))), ["unknown_state"]);
}

#[test]
fn states_a_state_that_does_not_parse_blocks_only_where_the_review_is_judged() {
    let mut snapshot = ready();
    snapshot.unreadable_states = vec![broken(CODEX)];
    let verdict = judged(&snapshot, &needing(1));
    assert_eq!(
        (codes(&verdict), verdict.state),
        (vec!["unknown_state"], State::Blocked)
    );
    assert!(verdict.findings[0].detail.contains("does not parse"));
    let mut unlisted = needing(1);
    unlisted.review.independent.repos = vec!["other".to_owned()];
    assert_eq!(judged(&snapshot, &unlisted).findings, []);
}

#[test]
fn states_a_request_or_a_run_from_before_the_head_was_ready_waits_from_then() {
    let mut asked = ready();
    asked.head_since = Some(ago(STUCK - 1));
    asked.requests = vec![request(HEAD, CODEX, ago(100 * STUCK))];
    let mut running = with(state(
        CODEX,
        HEAD,
        BotStatus::Running,
        None,
        ago(100 * STUCK),
    ));
    running.head_since = Some(ago(STUCK - 1));
    for snapshot in [asked, running] {
        assert_eq!(
            codes(&judged(&snapshot, &needing(1))),
            ["bot_review_pending"]
        );
    }
}
