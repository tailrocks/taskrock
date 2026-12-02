//! One test per wait code.

use super::{State, check, codes, judge, ready};
use crate::pr::snapshot::QueueEntry;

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
