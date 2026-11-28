use super::*;

#[test]
fn snapshot_newer_suite_governs_even_when_old_rerun_has_higher_check_id() {
    let mut old_run = run(10, 5, 100, "feature", "pull_request", "completed");
    old_run["run_attempt"] = json!(2);
    let runs = vec![
        old_run,
        run(20, 5, 200, "feature", "pull_request", "completed"),
    ];
    for (old, new, failed) in [("success", "failure", true), ("failure", "success", false)] {
        let mut old_check = check(40, 100, "completed");
        old_check["conclusion"] = json!(old);
        let mut new_check = check(20, 200, "completed");
        new_check["conclusion"] = json!(new);
        let found = codes(vec![old_check, new_check], Ok(runs.clone()), None);
        assert_eq!(
            found.contains(&"check_failed".to_owned()),
            failed,
            "{found:?}"
        );
    }
}

#[test]
fn snapshot_pinned_status_alone_and_alongside_check() {
    for (check_present, state, expected) in [(false, "success", false), (true, "failure", true)] {
        let mut case = Case::recorded(2963);
        case.rules = Ok(json!([[{"type":"required_status_checks","parameters":{"required_status_checks":[{"context":"Required","integration_id":42}]}}]]).to_string());
        let mut external = check(10, 100, "completed");
        external["app"] = json!({"id":42,"slug":"external"});
        let checks = if check_present {
            vec![external]
        } else {
            vec![]
        };
        case.checks = json!({"total_count":checks.len(),"check_runs":checks}).to_string();
        case.status =
            json!({"total_count":1,"statuses":[{"context":"Required","state":state}]}).to_string();
        let gh = case.gh().fail("taskrock.toml", "gh: Not Found (HTTP 404)");
        let (_, verdict) = status::verdict(&gh, &case.link()).expect("verdict");
        assert_eq!(
            verdict
                .findings
                .iter()
                .any(|finding| ["checks_pending", "check_failed"].contains(&finding.code.as_str())),
            expected,
            "{:?}",
            verdict.findings
        );
    }
}
