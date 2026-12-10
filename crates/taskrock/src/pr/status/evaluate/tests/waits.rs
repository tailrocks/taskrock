//! One test per wait code.

use super::independent::{CODEX, old, state, with};
use super::{State, Verdict, check, codes, judge, ready};
use crate::config::{self, Required};
use crate::pr::snapshot::case_tests::Case;
use crate::pr::snapshot::{BotStatus, QueueEntry, read};

#[test]
fn evaluate_mergeability_pending_when_github_has_not_decided() {
    let mut snapshot = ready();
    snapshot.mergeable = None;
    assert_eq!(codes(&judge(&snapshot)), ["mergeability_pending"]);
}

#[test]
fn evaluate_checks_pending_for_a_required_name_with_no_fact() {
    let mut snapshot = ready();
    snapshot.checks.clear();
    let verdict = judge(&snapshot);
    assert_eq!(codes(&verdict), ["checks_pending"]);
    assert_eq!(verdict.findings[0].items, ["Required"]);
}

#[test]
fn evaluate_checks_pending_for_a_check_that_is_not_completed() {
    let mut snapshot = ready();
    snapshot.checks = vec![crate::pr::snapshot::CheckFact {
        name: "Required".into(),
        completed: false,
        conclusion: None,
    }];
    assert_eq!(codes(&judge(&snapshot)), ["checks_pending"]);
}

#[test]
fn evaluate_a_check_that_is_not_required_is_not_judged() {
    let mut snapshot = ready();
    snapshot.checks.push(check("Extra", Some("failure")));
    assert_eq!(judge(&snapshot).findings, []);
}

/// The pull 3033 after `edit`, without its bot threads, which would be findings.
fn judged_3033(edit: impl FnOnce(&mut Case)) -> Verdict {
    let mut case = Case::recorded(3033);
    // Two minutes after the time that a comment without one gets.
    case.date = "Thu, 26 Nov 2026 19:52:00 GMT".to_owned();
    edit(&mut case);
    let mut snapshot = read(&case.gh(), &case.link()).expect("snapshot reads");
    assert!(snapshot.problems.is_empty(), "{:?}", snapshot.problems);
    snapshot.threads.clear();
    super::evaluate(&snapshot, &config::default(), &case.link())
}

#[test]
fn evaluate_null_security_review_as_pending_when_codex_is_configured() {
    let verdict = judged_3033(|case| {
        case.comments =
            include_str!("../../../../../fixtures/pr/comments-codex-security-unrun.json")
                .to_owned();
    });
    assert!(codes(&verdict).contains(&"bot_review_pending"));
}

#[test]
fn evaluate_null_codex_commit_sha_as_pending_for_the_current_head() {
    let verdict = judged_3033(|case| {
        case.comments = case.comments.replacen(
            r#"\"commit_sha\":\"3b6cd7b7a4bea711be14782afc0bf464ac82fc13\""#,
            r#"\"commit_sha\":null"#,
            1,
        );
    });
    assert!(codes(&verdict).contains(&"bot_review_pending"));
    assert!(!codes(&verdict).contains(&"unknown_state"));
}

#[test]
fn evaluate_queued_when_the_pull_request_is_in_the_queue() {
    let mut snapshot = ready();
    snapshot.queue.entry = Some(QueueEntry {
        state: "AWAITING_CHECKS".into(),
        position: Some(1),
    });
    assert_eq!(codes(&judge(&snapshot)), ["queued"]);
}

#[test]
fn evaluate_checks_pending_when_no_required_check_is_readable_and_none_has_started() {
    let mut snapshot = ready();
    snapshot.required_checks.clear();
    snapshot.checks.clear();
    let verdict = judge(&snapshot);
    assert_eq!(codes(&verdict), ["checks_pending"]);
    assert_eq!(
        verdict.findings[0].detail,
        "No check has started on the head yet."
    );
    assert_eq!(verdict.state, State::Waiting);
}

#[test]
fn evaluate_one_completed_check_is_enough_when_no_required_check_is_readable() {
    let mut snapshot = ready();
    snapshot.required_checks.clear();
    snapshot.checks = vec![check("Any", Some("success"))];
    assert_eq!(judge(&snapshot).findings, []);
}

#[test]
fn evaluate_readable_required_checks_keep_their_rule_when_other_checks_exist() {
    let mut snapshot = ready();
    snapshot.checks = vec![check("Extra", Some("success"))];
    let verdict = judge(&snapshot);
    assert_eq!(codes(&verdict), ["checks_pending"]);
    assert_eq!(verdict.findings[0].items, ["Required"]);
}

#[test]
fn evaluate_checks_pending_while_the_only_check_runs_and_no_required_check_is_readable() {
    let mut snapshot = ready();
    snapshot.required_checks.clear();
    snapshot.checks = vec![crate::pr::snapshot::CheckFact {
        name: "Build".into(),
        completed: false,
        conclusion: None,
    }];
    let verdict = judge(&snapshot);
    assert_eq!(codes(&verdict), ["checks_pending"]);
    assert_eq!(verdict.state, State::Waiting);
    assert_eq!(verdict.findings[0].items, ["Build"]);
}

#[test]
fn evaluate_a_failed_exact_head_independent_review_blocks_when_required() {
    let snapshot = with(state(
        CODEX,
        super::HEAD,
        BotStatus::Failed,
        None,
        super::NOW,
    ));
    let mut config = config::default();
    config.review.independent.required = Required::Count(1);
    let verdict = super::evaluate(&snapshot, &config, &super::link());
    assert_eq!(codes(&verdict), ["bot_review_failed"]);
    assert_eq!(verdict.state, State::Blocked);
    assert_eq!(
        verdict.next,
        "owner: inspect the failed Codex review and decide how to proceed"
    );
}

#[test]
fn evaluate_a_failed_exact_head_review_does_not_gate_when_unconfigured() {
    let snapshot = with(state(
        CODEX,
        super::HEAD,
        BotStatus::Failed,
        None,
        super::NOW,
    ));
    let mut config = config::default();
    config.review.independent.reviewers.clear();
    let verdict = super::evaluate(&snapshot, &config, &super::link());
    assert_eq!(verdict.findings, []);
    assert_eq!(verdict.state, State::Ready);
}

#[test]
fn evaluate_a_failed_review_of_an_older_head_is_not_a_terminal_blocker() {
    let old_head = old();
    let snapshot = with(state(CODEX, &old_head, BotStatus::Failed, None, super::NOW));
    let mut config = config::default();
    config.review.independent.required = Required::Count(1);
    let verdict = super::evaluate(&snapshot, &config, &super::link());
    assert_eq!(codes(&verdict), ["bot_review_missing"]);
}
