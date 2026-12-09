//! Tests of the facts that a recorded pull request does not show.

use super::case_tests::{Case, page, queued};
use super::read;
use crate::pr::status;
use serde_json::json;

const SHA: &str = "0123456789abcdef0123456789abcdef01234567";

/// One review with a verdict `word`, submitted at `at`.
fn note(at: &str, word: &str) -> String {
    format!(
        r#"{{"user":{{"login":"r"}},"submitted_at":"{at}","body":"Reviewer: r\nFindings.\n\nVERDICT: {word} head={SHA}"}}"#
    )
}

#[test]
fn snapshot_verdicts_of_reviews_are_ordered_by_time() {
    let mut case = Case::recorded(2963);
    let late = note("2026-03-01T00:00:00Z", "FAIL");
    let early = note("2026-01-01T00:00:00Z", "PASS");
    case.reviews = format!("[[{late},{early}]]");
    let found = read(&case.gh(), &case.link())
        .expect("the pull is read")
        .verdicts;
    let found: Vec<_> = found.iter().map(|v| (v.at.as_str(), v.pass)).collect();
    assert_eq!(
        found,
        [
            ("2026-01-01T00:00:00Z", true),
            ("2026-03-01T00:00:00Z", false),
        ]
    );
}

#[test]
fn snapshot_the_merge_queue_rule_alone_means_a_queue() {
    let mut case = Case::recorded(2963);
    case.graphs = vec![page(1, None, 1)];
    assert!(
        read(&case.gh(), &case.link())
            .expect("read")
            .queue
            .has_queue
    );
    case.rules = Ok("[[]]".to_owned());
    assert!(
        !read(&case.gh(), &case.link())
            .expect("read")
            .queue
            .has_queue
    );
}

#[test]
fn snapshot_an_error_on_a_later_page_keeps_the_earlier_pages() {
    let mut case = Case::recorded(2963);
    case.rules = Ok("[[]]".to_owned());
    case.graphs = vec![queued(&page(3, Some("C1"), 101))];
    let gh = case.gh().fail("graphql", "gh: Bad Gateway (HTTP 502)");
    let snapshot = read(&gh, &case.link()).expect("the pull is read");
    assert_eq!(snapshot.threads.len(), 3);
    assert!(snapshot.queue.has_queue);
    let entry = snapshot.queue.entry.as_ref();
    assert_eq!(
        entry.map(|e| (e.state.as_str(), e.position)),
        Some(("QUEUED", Some(2)))
    );
    let problems = &snapshot.problems;
    assert_eq!(problems.len(), 4, "{problems:?}");
    assert_eq!(
        problems
            .iter()
            .filter(|p| p.contains("101 comments"))
            .count(),
        3
    );
    let last = &problems[3];
    assert!(
        last.contains("later pages") && last.contains("only the 3 threads"),
        "{last}"
    );
}

/// The names and conclusions of the checks and the finding codes that `status` gives, when the
/// head has the check runs `runs`: `(id, name, conclusion)`, in the order GitHub lists them.
fn judged_runs(runs: &[(u64, &str, &str)]) -> (Vec<(String, String)>, Vec<&'static str>) {
    let mut case = Case::recorded(2963);
    let runs: Vec<_> = runs
        .iter()
        .map(|(id, name, conclusion)| json!({"id": id, "name": name, "status": "completed", "conclusion": conclusion}))
        .collect();
    case.checks = json!({"total_count": runs.len(), "check_runs": runs}).to_string();
    case.status = r#"{"total_count":0,"statuses":[]}"#.to_owned();
    let gh = case.gh().fail("taskrock.toml", "gh: Not Found (HTTP 404)");
    let (snapshot, judged) = status::verdict(&gh, &case.link()).expect("the pull is judged");
    let checks = snapshot.checks.into_iter();
    let checks = checks.map(|c| (c.name, c.conclusion.unwrap_or_default()));
    let codes = judged.findings.iter().map(|f| f.code.as_str());
    (checks.collect(), codes.collect())
}

#[test]
fn snapshot_keeps_only_the_newest_run_of_a_check_name() {
    let pair = |old: &'static str, new: &'static str, newest_first: bool| {
        let mut runs = vec![
            (10, "Required", old),
            (20, "Other", "success"),
            (30, "Required", new),
        ];
        if newest_first {
            runs.reverse();
        }
        judged_runs(&runs)
    };
    for newest_first in [false, true] {
        let (checks, codes) = pair("failure", "success", newest_first);
        assert_eq!(checks.len(), 2, "{checks:?}");
        assert!(checks.contains(&("Required".to_owned(), "success".to_owned())));
        assert!(!codes.contains(&"check_failed"), "{codes:?}");
        let (checks, codes) = pair("success", "failure", newest_first);
        assert!(checks.contains(&("Required".to_owned(), "failure".to_owned())));
        assert!(codes.contains(&"check_failed"), "{codes:?}");
    }
    // A name keeps the place of its first appearance.
    let (checks, _) = judged_runs(&[
        (10, "Required", "failure"),
        (20, "Other", "success"),
        (30, "Required", "success"),
    ]);
    assert_eq!(checks[0].0, "Required");
}

/// One page of check runs for ids `ids`, of a head that says it has `total`. `Required` fails at
/// id 5 and passes at id 140, so only its latest run passes.
fn runs_page(total: u64, ids: std::ops::RangeInclusive<u64>) -> String {
    let run = |id: u64| {
        let (name, conclusion) = match id {
            5 => ("Required".to_owned(), "failure"),
            140 => ("Required".to_owned(), "success"),
            _ => (format!("check-{id}"), "success"),
        };
        json!({"id": id, "name": name, "status": "completed", "conclusion": conclusion})
    };
    json!({"total_count": total, "check_runs": ids.map(run).collect::<Vec<_>>()}).to_string()
}

/// What `status` made of a head whose check-run pages answer `pages` in turn.
struct Paged {
    snapshot: super::PullSnapshot,
    codes: Vec<String>,
    requests: Vec<String>,
}

fn judged_pages(pages: &[Result<String, &str>]) -> Paged {
    let mut case = Case::recorded(2963);
    case.checks = pages[0].clone().expect("the first page is read");
    case.status = r#"{"total_count":0,"statuses":[]}"#.to_owned();
    let gh = case.gh().fail("taskrock.toml", "gh: Not Found (HTTP 404)");
    let gh = pages[1..].iter().fold(gh, |gh, page| match page {
        Ok(body) => gh.ok("check-runs", body),
        Err(stderr) => gh.fail("check-runs", stderr),
    });
    let (snapshot, judged) = status::verdict(&gh, &case.link()).expect("the pull is judged");
    let codes = judged
        .findings
        .iter()
        .map(|f| f.code.as_str().to_owned())
        .collect();
    let requests = gh
        .calls()
        .into_iter()
        .map(|(call, _)| call)
        .filter(|call| call.contains("check-runs"))
        .collect();
    Paged {
        snapshot,
        codes,
        requests,
    }
}

fn is_unknown(paged: &Paged) -> bool {
    paged.codes.iter().any(|code| code == "unknown_state")
}

#[test]
fn snapshot_reads_every_check_run_across_pages_and_judges_the_latest_per_name() {
    let paged = judged_pages(&[Ok(runs_page(150, 1..=100)), Ok(runs_page(150, 101..=150))]);
    assert_eq!(paged.snapshot.checks.len(), 149, "150 runs, one name twice");
    let required = paged.snapshot.checks.iter().find(|c| c.name == "Required");
    assert_eq!(
        required.and_then(|c| c.conclusion.as_deref()),
        Some("success")
    );
    assert!(
        paged.snapshot.problems.is_empty(),
        "{:?}",
        paged.snapshot.problems
    );
    assert!(
        !is_unknown(&paged) && !paged.codes.iter().any(|c| c == "check_failed"),
        "{:?}",
        paged.codes
    );
}

#[test]
fn snapshot_follows_the_check_run_pages_until_done() {
    let paged = judged_pages(&[Ok(runs_page(150, 1..=100)), Ok(runs_page(150, 101..=150))]);
    let calls = paged.requests;
    assert_eq!(calls.len(), 2, "{calls:?}");
    assert!(
        calls[0].contains("page=1") && calls[1].contains("page=2"),
        "{calls:?}"
    );
}

#[test]
fn snapshot_an_error_on_the_second_check_run_page_is_unknown_state() {
    let paged = judged_pages(&[
        Ok(runs_page(150, 1..=100)),
        Err("gh: Bad Gateway (HTTP 502)"),
    ]);
    assert!(
        paged
            .snapshot
            .problems
            .iter()
            .any(|p| p.contains("check runs could not be read"))
    );
    assert!(is_unknown(&paged), "{:?}", paged.codes);
}

#[test]
fn snapshot_a_shifted_check_run_offset_is_unknown_state() {
    // A run appeared between the reads: page 2 repeats id 100 and says 151, and run 151 is unread.
    let paged = judged_pages(&[Ok(runs_page(150, 1..=100)), Ok(runs_page(151, 100..=150))]);
    let problems = &paged.snapshot.problems;
    assert!(
        problems
            .iter()
            .any(|p| p.contains("changed from 150 to 151")),
        "{problems:?}"
    );
    assert!(is_unknown(&paged), "{:?}", paged.codes);
}

#[test]
fn snapshot_a_check_run_page_that_adds_no_new_run_is_unknown_state() {
    // The API ignored `page`: page 2 is page 1 again.
    let paged = judged_pages(&[Ok(runs_page(150, 1..=100)), Ok(runs_page(150, 1..=100))]);
    let problems = &paged.snapshot.problems;
    assert!(
        problems.iter().any(|p| p.contains("only 100 were read")),
        "{problems:?}"
    );
    assert!(is_unknown(&paged), "{:?}", paged.codes);
    assert_eq!(paged.requests.len(), 2, "{:?}", paged.requests);
}

#[test]
fn snapshot_an_empty_check_run_page_before_the_total_is_unknown_state() {
    let paged = judged_pages(&[
        Ok(runs_page(101, 1..=1)),
        Ok(r#"{"total_count":101,"check_runs":[]}"#.to_owned()),
    ]);
    let problems = &paged.snapshot.problems;
    assert!(
        problems
            .iter()
            .any(|p| p.contains("101 check runs and only 1 were read")),
        "{problems:?}"
    );
    assert!(paged.requests[1].contains("page=2"), "{:?}", paged.requests);
    assert!(is_unknown(&paged));
}

#[test]
fn snapshot_stops_after_the_page_cap_and_says_so() {
    let answers: Vec<_> = (0..11)
        .map(|n| Ok(runs_page(5000, n * 100 + 1..=n * 100 + 100)))
        .collect();
    let paged = judged_pages(&answers);
    assert_eq!(paged.requests.len(), 10, "{:?}", paged.requests);
    let problems = &paged.snapshot.problems;
    assert!(
        problems.iter().any(|p| p.contains("more than 10 pages")),
        "{problems:?}"
    );
    assert!(is_unknown(&paged));
}
