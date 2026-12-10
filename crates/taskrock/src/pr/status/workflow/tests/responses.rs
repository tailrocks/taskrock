//! How the check-run responses are read: with headers, and over more than one page.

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

/// A head of 150 check runs on two pages, read twice, whose required Actions check (suite 100)
/// is on `page` (1 or 2). The old run 10 of suite 100 is complete and run 20 of suite 200 has no
/// check yet.
fn state_with_the_required_check_on_page(page: usize) -> State {
    let filler = |id: u64| json!({"id":id,"name":format!("filler-{id}"),"status":"completed","conclusion":"success","app":{"slug":"other"},"check_suite":{"id":900}});
    let body = |runs: Vec<Value>| json!({"total_count":150,"check_runs":runs}).to_string();
    let mut pages = [
        (101..200).map(filler).collect::<Vec<_>>(),
        (200..250).map(filler).collect(),
    ];
    pages[page - 1].push(check(10, 100, "github-actions", "success"));
    let [first, second] = pages.map(body);
    let rule = json!([[{"type":"required_status_checks","parameters":{"required_status_checks":[{"context":"Required"}]}}]]);
    let gh = fake_pages(
        &[first.clone(), second.clone(), first, second],
        Ok(rule),
        empty_status(),
        Ok(workflows(vec![
            run(10, 100, "pull_request", "completed"),
            run(20, 200, "pull_request", "in_progress"),
        ])),
        false,
    );
    state(&gh)
}

#[test]
fn snapshot_a_required_check_on_any_of_two_pages_still_waits_for_a_newer_workflow() {
    for page in [1, 2] {
        assert_eq!(
            state_with_the_required_check_on_page(page),
            State::Waiting,
            "page {page}"
        );
    }
}
