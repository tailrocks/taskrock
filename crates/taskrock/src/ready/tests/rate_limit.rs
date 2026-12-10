use crate::gh::FakeGh;

use super::super::run;

const RESET: &str = "2030-01-02 03:04:05 UTC";
const LIMITED: &str = r#"{"data":null,"errors":[{"type":"RATE_LIMITED","message":"API rate limit exceeded","extensions":{"resetAt":"2030-01-02T03:04:05Z"}}]}"#;

#[test]
fn ready_exits_four_and_prints_reset_without_more_calls() {
    let gh = FakeGh::new().ok("graphql", LIMITED);
    let error =
        run(&gh, "https://github.com/o/r/issues/7", false, false).expect_err("rate limited");
    assert_eq!(error.exit_code(), 4);
    assert!(error.to_string().contains(RESET), "{error}");
    assert_eq!(gh.calls().len(), 1, "{:?}", gh.calls());
}
