//! Tests of the scripted `Gh`.

use crate::error::Error;
use crate::gh::FakeGh;
use crate::gh::Gh as _;

#[test]
fn replies_are_used_once_in_order() {
    let gh = FakeGh::new().ok("one", "first").ok("one", "second");
    let first = gh.run(&["get", "one"], None).expect("first reply");
    let second = gh.run(&["get", "one"], None).expect("second reply");
    assert_eq!(first, "first");
    assert_eq!(second, "second");
}

#[test]
fn call_without_reply_fails() {
    let gh = FakeGh::new();
    let error = gh.run(&["api", "missing"], None).expect_err("no reply");
    match error {
        Error::Gh { args, stderr, .. } => {
            assert_eq!(args, "api missing");
            assert_eq!(stderr, "no fake reply for: api missing");
        }
        other => panic!("expected Error::Gh, got {other}"),
    }
}

#[test]
fn calls_returns_arguments_and_input() {
    let gh = FakeGh::new().ok("api", "{}");
    gh.run(&["api", "path"], Some("body")).expect("reply");
    assert_eq!(
        gh.calls(),
        [("api path".to_owned(), Some("body".to_owned()))]
    );
}

#[test]
fn included_puts_the_date_header_before_the_body() {
    let reply = crate::gh::included("Wed, 02 Dec 2026 12:00:00 GMT", "{\"a\":1}");
    let (head, body) = reply.split_once("\r\n\r\n").expect("an empty line");
    assert!(head.starts_with("HTTP/2.0 200 OK\r\n") && head.contains("\r\nDate: Wed, 02 Dec"));
    assert_eq!(body, "{\"a\":1}");
}

#[test]
fn only_unknown_owner_type_triggers_retry() {
    assert!(super::should_retry("gh: unknown owner type"));
    assert!(!super::should_retry("gh: API rate limit exceeded"));
    assert!(!super::should_retry("gh: secondary rate limit"));
}
