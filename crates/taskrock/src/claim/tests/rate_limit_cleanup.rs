use super::super::claim;
use super::{FIELDS, TASK, URL, base, pages};

#[test]
fn rate_limited_claim_cleans_up_once_even_when_cleanup_says_unknown_owner_type() {
    let gh = base(&pages(TASK, None))
        .ok("POST", "{}")
        .ok("fields", &format!("[{FIELDS}]"))
        .fail("PATCH", "gh: API rate limit exceeded")
        .ok(
            "rate_limit",
            r#"{"resources":{"core":{"reset":1893553445}}}"#,
        )
        .fail("DELETE", "gh: unknown owner type");
    let error = claim(&gh, URL).expect_err("rate limited");
    assert_eq!(error.exit_code(), 4);
    let calls = gh.calls();
    let patch = calls
        .iter()
        .position(|(call, _)| call.contains("PATCH"))
        .expect("status write");
    let tail: Vec<&str> = calls[patch + 1..]
        .iter()
        .map(|(call, _)| call.as_str())
        .collect();
    assert_eq!(
        tail,
        [
            "api rate_limit",
            "api -X DELETE repos/o/r/git/refs/heads/feat/issue-7"
        ]
    );
}
