//! The clock of a snapshot is the `Date` header of GitHub, never the clock of this machine.

use super::case_tests::Case;
use super::{PullSnapshot, Timestamp, read};
use serde_json::json;

fn read_dated(date: &str) -> PullSnapshot {
    let mut case = Case::recorded(2963);
    case.date = date.to_owned();
    read(&case.gh(), &case.link(), &case.reviewers).expect("the pull is read")
}

#[test]
fn clock_the_snapshot_reads_the_date_header_of_the_pull_request() {
    let snapshot = read_dated("Tue, 24 Nov 2026 10:00:00 GMT");
    assert_eq!(
        snapshot.read_at,
        Timestamp::parse("2026-11-24T10:00:00Z").expect("a time")
    );
    assert!(snapshot.problems.is_empty(), "{:?}", snapshot.problems);
}

#[test]
fn clock_a_date_that_cannot_be_read_is_a_problem_and_not_a_guess() {
    for date in [
        "",
        "soon",
        "Tue, 24 Nov 2026 10:00:00 PST",
        "Tue, 24 Foo 2026 10:00:00 GMT",
    ] {
        let snapshot = read_dated(date);
        assert_eq!(snapshot.read_at, Timestamp::default(), "{date}");
        assert!(snapshot.problems[0].contains("Date header"), "{date}");
    }
}

#[test]
fn clock_uses_the_earliest_check_suite_creation_across_pages() {
    let mut case = Case::recorded(2963);
    case.checks = json!({"total_count": 1, "check_runs": [
        {"id": 1, "name": "Required", "status": "in_progress", "started_at": "2026-11-20T00:00:00Z"}
    ]})
    .to_string();
    case.suites = json!([
        {"total_count": 2, "check_suites": [{"created_at": "2026-12-02T11:50:00Z"}]},
        {"total_count": 2, "check_suites": [{"created_at": "2026-12-02T11:40:00Z"}]}
    ])
    .to_string();
    let snapshot = read(&case.gh(), &case.link(), &case.reviewers).expect("the pull is read");
    assert_eq!(
        snapshot.head_since,
        Timestamp::parse("2026-12-02T11:40:00Z")
    );
    assert_eq!(
        snapshot
            .read_at
            .since(snapshot.head_since.expect("a suite")),
        20 * 60
    );
    assert_eq!(snapshot.problems, [] as [String; 0]);
}

#[test]
fn clock_the_wait_starts_at_the_later_of_the_suite_and_the_last_ready_for_review() {
    let event = |event: &str, at: &str| json!({"event": event, "created_at": at});
    let since = |events: Result<serde_json::Value, ()>| {
        let mut case = Case::recorded(2963);
        case.suites = json!([{"total_count": 1,
            "check_suites": [{"created_at": "2026-12-02T11:00:00Z"}]}])
        .to_string();
        case.events = events.map_or_else(|()| "nonsense".to_owned(), |e| e.to_string());
        read(&case.gh(), &case.link(), &case.reviewers).expect("the pull is read")
    };
    let later = since(Ok(json!([
        [event("ready_for_review", "2026-12-02T11:30:00Z")],
        [
            event("ready_for_review", "2026-12-02T11:45:00Z"),
            event("labeled", "2026-12-02T11:55:00Z")
        ]
    ])));
    assert_eq!(later.head_since, Timestamp::parse("2026-12-02T11:45:00Z"));
    let earlier = since(Ok(json!([[event(
        "ready_for_review",
        "2026-12-02T10:00:00Z"
    )]])));
    assert_eq!(earlier.head_since, Timestamp::parse("2026-12-02T11:00:00Z"));
    assert!(since(Err(())).problems[0].contains("issue events"));
}

#[test]
fn clock_incomplete_check_suite_data_cannot_start_the_wait() {
    let mut case = Case::recorded(2963);
    case.suites =
        r#"[{"total_count":2,"check_suites":[{"created_at":"2026-12-02T11:50:00Z"}]}]"#.to_owned();
    let snapshot = read(&case.gh(), &case.link(), &case.reviewers).expect("the pull is read");
    assert!(snapshot.head_since.is_none());
    assert!(
        snapshot
            .problems
            .iter()
            .any(|problem| problem.contains("only 1 of 2 check suites"))
    );
}
