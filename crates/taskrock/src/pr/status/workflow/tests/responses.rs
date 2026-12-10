//! A check-run response that carries headers is read like a bare one.

use super::*;

struct HeaderChecks<'a>(&'a FakeGh);
impl crate::gh::Gh for HeaderChecks<'_> {
    fn run(&self, args: &[&str], input: Option<&str>) -> Result<String, crate::error::Error> {
        let stdout = self.0.run(args, input)?;
        if args.iter().any(|arg| arg.contains("/check-runs?")) {
            Ok(format!(
                "HTTP/2 200 OK\r\nx-ratelimit-remaining: 5000\r\n\r\n{stdout}"
            ))
        } else {
            Ok(stdout)
        }
    }
}

#[test]
fn snapshot_header_bearing_check_response_keeps_baseline_ready() {
    let gh = scene(vec![run(10, 100, "pull_request", "completed")]);
    assert_eq!(state(&HeaderChecks(&gh)), State::Ready);
}
