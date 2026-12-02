//! `evaluate` on the recorded pull requests of tailrocks/velnor-new.

use super::{State, Verdict, codes, evaluate};
use crate::config;
use crate::pr::snapshot::case_tests::Case;
use crate::pr::snapshot::read;

/// The recorded pull request, as GitHub answers it `date`.
fn recorded_at(number: u64, date: &str) -> Verdict {
    let mut case = Case::recorded(number);
    case.date = date.to_owned();
    let snapshot = read(&case.gh(), &case.link()).expect("the pull is read");
    evaluate(&snapshot, &config::default(), &case.link())
}

/// The recorded pull request, read two minutes after its Codex comment was last edited.
fn recorded(number: u64) -> Verdict {
    recorded_at(number, "Sat, 28 Nov 2026 02:30:00 GMT")
}

#[test]
fn evaluate_the_merged_pull_2932_is_merged() {
    let verdict = recorded(2932);
    assert_eq!(verdict.state, State::Merged);
    assert_eq!(
        verdict.next,
        "merged as e9830e2dc6ab82db1e47e4ca909b4b53672ce2c2"
    );
}

#[test]
fn evaluate_the_conflicting_pull_2963_is_blocked_by_the_builder() {
    let verdict = recorded(2963);
    assert_eq!(verdict.state, State::Blocked);
    assert_eq!(
        codes(&verdict),
        [
            "conflict",
            "check_failed",
            "bot_review_stuck",
            "closes_missing"
        ]
    );
}

#[test]
fn evaluate_the_stacked_pull_3033_is_blocked_with_twelve_blocking_threads() {
    let verdict = recorded(3033);
    assert_eq!(verdict.state, State::Blocked);
    assert_eq!(
        codes(&verdict),
        [
            "base_not_default",
            "threads_blocking",
            "verdict_missing",
            "bot_review_findings",
            "checks_pending"
        ]
    );
    assert_eq!(verdict.findings[1].items.len(), 12);
}

#[test]
fn evaluate_the_queued_pull_3084_waits_for_the_queue() {
    let verdict = recorded(3084);
    assert_eq!(verdict.state, State::Waiting);
    assert_eq!(codes(&verdict), ["bot_review_pending", "queued"]);
}

/// The Codex comment of the pull 3033 says its security review runs, last edited at
/// 2026-11-28T02:27:55Z. The clock of this machine is years past that: only the `Date` of GitHub
/// may decide that the wait is over.
#[test]
fn evaluate_a_wait_is_measured_by_the_date_of_github_and_not_by_this_machine() {
    let evaluate_at = |date: &str| {
        let mut case = Case::recorded(3033);
        case.date = date.to_owned();
        let mut snapshot = read(&case.gh(), &case.link()).expect("the pull is read");
        snapshot.threads.clear();
        evaluate(&snapshot, &config::default(), &case.link())
    };
    let waits = evaluate_at("Sat, 28 Nov 2026 02:57:54 GMT");
    assert!(
        codes(&waits).contains(&"bot_review_pending"),
        "{:?}",
        codes(&waits)
    );
    assert!(!codes(&waits).contains(&"bot_review_stuck"));
    let stuck = evaluate_at("Sat, 28 Nov 2026 02:57:55 GMT");
    assert!(
        codes(&stuck).contains(&"bot_review_stuck"),
        "{:?}",
        codes(&stuck)
    );
    assert!(!codes(&stuck).contains(&"bot_review_pending"));
}
