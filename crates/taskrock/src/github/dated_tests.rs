//! `get_dated`: the body and the `Date` header of one answer.

use crate::error::Error;
use crate::gh::FakeGh;
use crate::github::get_dated;

#[test]
fn get_dated_returns_the_body_and_the_date_header() {
    let gh = FakeGh::new().ok(
        "pulls/5",
        &crate::gh::included("Wed, 02 Dec 2026 12:00:00 GMT", "{\"number\":5}"),
    );
    let (body, date) = get_dated(&gh, "repos/o/r/pulls/5").expect("answers");
    assert_eq!(body["number"], 5);
    assert_eq!(date.as_deref(), Some("Wed, 02 Dec 2026 12:00:00 GMT"));
    assert!(gh.calls()[0].0.contains("--include"));
}

#[test]
fn get_dated_reads_headers_in_any_case_and_with_bare_newlines() {
    let gh = FakeGh::new().ok(
        "path-a",
        "HTTP/1.1 200 OK\nDATE:  Wed, 02 Dec 2026 12:00:00 GMT \n\n[1]",
    );
    let (body, date) = get_dated(&gh, "path-a").expect("answers");
    assert_eq!(body, serde_json::json!([1]));
    assert_eq!(date.as_deref(), Some("Wed, 02 Dec 2026 12:00:00 GMT"));
}

#[test]
fn get_dated_has_no_date_without_headers_or_without_a_date_header() {
    let gh = FakeGh::new().ok("path-a", "{\"x\":1}").ok(
        "path-b",
        "HTTP/2.0 200 OK\r\nServer: GitHub.com\r\n\r\n{\"x\":2}",
    );
    assert_eq!(get_dated(&gh, "path-a").expect("answers").1, None);
    let (body, date) = get_dated(&gh, "path-b").expect("answers");
    assert_eq!((body["x"].as_i64(), date), (Some(2), None));
}

#[test]
fn get_dated_refuses_a_body_that_is_not_json() {
    let gh = FakeGh::new().ok("path-a", "HTTP/2.0 200 OK\r\nDate: x\r\n\r\nnot json");
    assert!(matches!(get_dated(&gh, "path-a"), Err(Error::Json(_))));
}

#[test]
fn dated_read_of_an_exhausted_budget_is_a_rate_limit() {
    let reply = "HTTP/2.0 403 Forbidden\r\nX-Ratelimit-Remaining: 0\r\nX-Ratelimit-Reset: 1796936235\r\n\r\n{}";
    let gh = FakeGh::new().ok("pulls/1", reply);
    assert!(matches!(
        get_dated(&gh, "repos/o/r/pulls/1"),
        Err(crate::error::Error::RateLimit { .. })
    ));
}
