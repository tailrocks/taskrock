use super::super::run;
use super::support::{URL, file};
use crate::gh::FakeGh;

const RESET: &str = "2030-01-02 03:04:05 UTC";
const LIMITED: &str = r#"{"data":null,"errors":[{"type":"RATE_LIMITED","message":"API rate limit exceeded","extensions":{"resetAt":"2030-01-02T03:04:05Z"}}]}"#;

#[test]
fn edit_exits_four_and_prints_reset_without_more_calls() {
    let gh = FakeGh::new()
        .ok("issues/7", r#"{"body":"old"}"#)
        .ok("graphql", LIMITED);
    let (_dir, path) = file("limited.md", "new");
    let error = run(&gh, URL, &path, false).expect_err("rate limited");
    assert_eq!(error.exit_code(), 4);
    assert!(error.to_string().contains(RESET), "{error}");
    assert_eq!(gh.calls().len(), 2, "{:?}", gh.calls());
}
