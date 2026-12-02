//! The clock of a snapshot is the `Date` header of GitHub, never the clock of this machine.

use super::case_tests::Case;
use super::{PullSnapshot, Timestamp, read};

fn read_dated(date: &str) -> PullSnapshot {
    let mut case = Case::recorded(2963);
    case.date = date.to_owned();
    read(&case.gh(), &case.link()).expect("the pull is read")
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
