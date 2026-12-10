use crate::error::Error;
use crate::gh::FakeGh;
use crate::github::{get, graphql, is_rate_limit_text};
use serde_json::json;

const RESET: &str = "2030-01-02 03:04:05 UTC";

#[test]
fn rest_403_documentation_url_does_not_trigger_rate_limit() {
    let body = r#"{"message":"Forbidden","documentation_url":"https://docs.github.com/rest/overview/resources-in-the-rest-api#rate-limits"}"#;
    let gh = FakeGh::new().fail_with_output("api", "gh: Forbidden (HTTP 403)", body);
    let error = get(&gh, "repos/o/r").expect_err("forbidden");
    assert!(matches!(error, Error::Gh { .. }), "{error}");
    assert_eq!(gh.calls().len(), 1);
}

#[test]
fn rest_429_header_prints_the_absolute_reset() {
    let response = "HTTP/2 429 Too Many Requests\r\nx-ratelimit-remaining: 0\r\nx-ratelimit-reset: 1893553445\r\n\r\n{\"message\":\"secondary limit\"}";
    let gh = FakeGh::new().ok("repos/o/r", response);
    let error = get(&gh, "repos/o/r").expect_err("limited");
    assert!(matches!(&error, Error::RateLimit { .. }), "{error}");
    assert_eq!(error.exit_code(), 4);
    assert!(error.to_string().contains(RESET), "{error}");
    assert_eq!(gh.calls().len(), 1);
}

#[test]
fn escape_laden_reset_is_not_printed() {
    let response = "HTTP/2 429 Too Many Requests\r\nx-ratelimit-remaining: 0\r\nx-ratelimit-reset: 2030-\x1b[31m01-02T03:04:05Z\r\n\r\n{}";
    let gh = FakeGh::new().ok("repos/o/r", response);
    let error = get(&gh, "repos/o/r").expect_err("limited");
    assert!(error.to_string().contains("reset time unknown"), "{error}");
    assert!(!error.to_string().contains('\x1b'), "{error}");
}

#[test]
fn rest_json_message_rate_limit_is_detected_without_headers() {
    let body = r#"{"message":"API rate limit exceeded for user ID 1."}"#;
    let gh = FakeGh::new()
        .fail_with_output("api", "gh: Forbidden (HTTP 403)", body)
        .ok(
            "rate_limit",
            r#"{"resources":{"core":{"reset":1893553445}}}"#,
        );
    let error = get(&gh, "repos/o/r").expect_err("limited");
    assert_eq!(error.exit_code(), 4);
    assert!(error.to_string().contains(RESET), "{error}");
    assert_eq!(gh.calls().len(), 2);
}

#[test]
fn stderr_only_rate_limit_uses_one_reset_lookup() {
    let gh = FakeGh::new().fail("api", "gh: API rate limit exceeded").ok(
        "rate_limit",
        r#"{"resources":{"core":{"reset":1893553445}}}"#,
    );
    let error = get(&gh, "repos/o/r").expect_err("limited");
    assert_eq!(error.exit_code(), 4);
    assert!(error.to_string().contains(RESET), "{error}");
    assert_eq!(
        gh.calls()
            .iter()
            .map(|(call, _)| call.as_str())
            .collect::<Vec<_>>(),
        ["api repos/o/r --include", "api rate_limit"]
    );
}

#[test]
fn rate_limit_stderr_phrases_are_detected_without_matching_urls() {
    for message in [
        "gh: API rate limit exceeded",
        "gh: API rate limit already exceeded for user ID 1.",
        "gh: secondary rate limit",
        "gh: was submitted too quickly",
    ] {
        assert!(is_rate_limit_text(message), "{message}");
    }
    assert!(!is_rate_limit_text(
        "https://docs.github.com/rate-limits documentation_url"
    ));
    assert!(!is_rate_limit_text("gh: unrelated rate limit details"));
}

#[test]
fn unrelated_json_message_with_rate_limit_mid_text_is_not_limited() {
    let body = r#"{"message":"An unrelated failure mentions rate limit information"}"#;
    let gh = FakeGh::new().fail_with_output("api", "gh: request failed", body);
    let error = get(&gh, "repos/o/r").expect_err("failure");
    assert!(matches!(error, Error::Gh { .. }), "{error}");
    assert_eq!(gh.calls().len(), 1);
}

#[test]
fn graphql_rate_limit_without_reset_uses_one_lookup() {
    let gh = FakeGh::new()
        .ok(
            "graphql",
            r#"{"errors":[{"type":"RATE_LIMITED","message":"limit"}]}"#,
        )
        .ok(
            "rate_limit",
            r#"{"resources":{"graphql":{"reset":1893553445}}}"#,
        );
    let error = graphql(&gh, "query", &json!({})).expect_err("limited");
    assert_eq!(error.exit_code(), 4);
    assert!(error.to_string().contains(RESET), "{error}");
    assert_eq!(gh.calls().len(), 2);
}

#[test]
fn failed_reset_lookup_keeps_rate_limit_exit_code() {
    let gh = FakeGh::new().ok(
        "graphql",
        r#"{"errors":[{"type":"RATE_LIMITED","message":"limit"}]}"#,
    );
    let error = graphql(&gh, "query", &json!({})).expect_err("limited");
    assert_eq!(error.exit_code(), 4);
    assert!(error.to_string().contains("reset time unknown"), "{error}");
    assert_eq!(gh.calls().len(), 2);
}

#[test]
fn failed_gh_with_an_exhausted_graphql_budget_exits_four_after_one_lookup() {
    let body = r#"{"errors":[{"type":"RATE_LIMIT","code":"graphql_rate_limit","message":"API rate limit already exceeded for user ID 1."}]}"#;
    let gh = FakeGh::new()
        .fail_with_output(
            "graphql",
            "gh: API rate limit already exceeded for user ID 1.",
            body,
        )
        .ok(
            "rate_limit",
            r#"{"resources":{"graphql":{"reset":1893553445}}}"#,
        );
    let error = graphql(&gh, "query", &json!({})).expect_err("limited");
    assert_eq!(error.exit_code(), 4);
    assert!(error.to_string().contains(RESET), "{error}");
    let calls: Vec<String> = gh.calls().into_iter().map(|(call, _)| call).collect();
    assert_eq!(calls, ["api graphql --input -", "api rate_limit"]);
}

#[test]
fn graphql_rate_limit_is_known_by_its_type_or_its_code() {
    for error in [r#""type":"RATE_LIMIT""#, r#""code":"graphql_rate_limit""#] {
        let body = format!(r#"{{"errors":[{{{error},"message":"limit"}}]}}"#);
        for gh in [
            FakeGh::new().ok("graphql", &body),
            FakeGh::new().fail_with_output("graphql", "gh: limit", &body),
        ] {
            let found = graphql(&gh, "query", &json!({})).expect_err("limited");
            assert_eq!(found.exit_code(), 4, "{error}: {found}");
        }
    }
}

/// The error of a `get` whose `gh` failed, after checking that it made no reset lookup.
fn limited_without_lookup(stderr: &str, stdout: &str) -> String {
    let gh = FakeGh::new().fail_with_output("api", stderr, stdout).ok(
        "rate_limit",
        r#"{"resources":{"core":{"reset":1893553445}}}"#,
    );
    let error = get(&gh, "repos/o/r").expect_err("limited");
    assert_eq!(error.exit_code(), 4);
    assert_eq!(gh.calls().len(), 1, "{:?}", gh.calls());
    error.to_string()
}

#[test]
fn retry_after_wins_over_the_primary_window() {
    let response = "HTTP/2 403 Forbidden\r\nretry-after: 60\r\nx-ratelimit-remaining: 4000\r\nx-ratelimit-reset: 1893553445\r\n\r\n{\"message\":\"You have exceeded a secondary rate limit\"}";
    let error = limited_without_lookup("gh: Forbidden (HTTP 403)", response);
    assert!(error.ends_with("; retry after 60 seconds"), "{error}");
}

#[test]
fn secondary_limit_without_retry_after_has_an_unknown_reset() {
    let in_body = "HTTP/2 403 Forbidden\r\nx-ratelimit-remaining: 4000\r\nx-ratelimit-reset: 1893553445\r\n\r\n{\"message\":\"You have exceeded a secondary rate limit\"}";
    for (stderr, stdout) in [
        ("gh: Forbidden (HTTP 403)", in_body),
        ("gh: was submitted too quickly", ""),
    ] {
        let error = limited_without_lookup(stderr, stdout);
        assert!(error.ends_with("; reset time unknown"), "{error}");
    }
}
