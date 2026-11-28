//! Workflow-run regressions at the snapshot and verdict seam.

use super::case_tests::Case;
use crate::pr::status;
use serde_json::json;

#[test]
fn snapshot_waits_for_a_newer_workflow_before_required_exists() {
    let mut case = Case::recorded(2963);
    case.checks = json!({"total_count": 1, "check_runs": [{"id": 10, "name": "Required",
        "status": "completed", "conclusion": "success", "app": {"slug": "github-actions"},
        "check_suite": {"id": 100}}]})
    .to_string();
    case.status = json!({"total_count": 0, "statuses": []}).to_string();
    let actions = json!({"total_count": 2, "workflow_runs": [
        {"id": 20, "workflow_id": 5, "check_suite_id": 200, "head_branch": "feature", "event": "pull_request", "status": "in_progress", "run_attempt": 1, "created_at": "2026-11-28T21:06:36Z"},
        {"id": 10, "workflow_id": 5, "check_suite_id": 100, "head_branch": "feature", "event": "pull_request", "status": "completed", "run_attempt": 1, "created_at": "2026-11-28T20:48:00Z"}
    ]}).to_string();
    let gh = case
        .gh()
        .ok("actions/runs", &actions)
        .fail("taskrock.toml", "gh: Not Found (HTTP 404)");
    let (_, verdict) = status::verdict(&gh, &case.link()).expect("verdict");
    assert!(
        verdict
            .findings
            .iter()
            .any(|f| f.code.as_str() == "checks_pending"),
        "{:?}",
        verdict.findings
    );
}

fn run(
    id: u64,
    workflow: u64,
    suite: u64,
    branch: &str,
    event: &str,
    state: &str,
) -> serde_json::Value {
    json!({"id":id,"workflow_id":workflow,"check_suite_id":suite,"head_branch":branch,"event":event,"status":state,"run_attempt":1,"created_at":format!("2026-11-28T20:{id:02}:00Z")})
}

fn check(id: u64, suite: u64, state: &str) -> serde_json::Value {
    json!({"id":id,"name":"Required","status":state,"conclusion":if state == "completed" { Some("success") } else { None },"app":{"slug":"github-actions"},"check_suite":{"id":suite}})
}

fn codes(
    checks: Vec<serde_json::Value>,
    runs: Result<Vec<serde_json::Value>, &str>,
    count: Option<u64>,
) -> Vec<String> {
    let mut case = Case::recorded(2963);
    case.checks = json!({"total_count":checks.len(),"check_runs":checks}).to_string();
    drop(checks);
    case.status = json!({"total_count":0,"statuses":[]}).to_string();
    let gh = case.gh().fail("taskrock.toml", "gh: Not Found (HTTP 404)");
    let gh = match runs {
        Ok(runs) => gh.ok(
            "actions/runs",
            &json!({"total_count":count.unwrap_or(runs.len() as u64),"workflow_runs":runs})
                .to_string(),
        ),
        Err(error) => gh.fail("actions/runs", error),
    };
    let (_, verdict) = status::verdict(&gh, &case.link()).expect("verdict");
    verdict
        .findings
        .iter()
        .map(|f| f.code.as_str().to_owned())
        .collect()
}

#[test]
fn snapshot_workflow_matching_ignores_unrelated_runs() {
    let old = run(10, 5, 100, "feature", "pull_request", "completed");
    for newer in [
        run(20, 6, 200, "feature", "pull_request", "in_progress"),
        run(20, 5, 200, "other", "pull_request", "in_progress"),
        run(20, 5, 200, "feature", "push", "in_progress"),
    ] {
        let found = codes(
            vec![check(10, 100, "completed")],
            Ok(vec![old.clone(), newer]),
            None,
        );
        assert!(!found.contains(&"checks_pending".to_owned()), "{found:?}");
        assert!(!found.contains(&"unknown_state".to_owned()), "{found:?}");
    }
}

#[test]
fn snapshot_workflow_emitted_checks_and_completed_missing() {
    let runs = vec![
        run(10, 5, 100, "feature", "pull_request", "completed"),
        run(20, 5, 200, "feature", "pull_request", "in_progress"),
    ];
    let pending = codes(
        vec![check(10, 100, "completed"), check(20, 200, "in_progress")],
        Ok(runs.clone()),
        None,
    );
    assert!(
        pending.contains(&"checks_pending".to_owned()),
        "{pending:?}"
    );
    let passed = codes(
        vec![check(10, 100, "completed"), check(20, 200, "completed")],
        Ok(runs),
        None,
    );
    assert!(!passed.contains(&"checks_pending".to_owned()), "{passed:?}");
    let runs = vec![
        run(10, 5, 100, "feature", "pull_request", "completed"),
        run(20, 5, 200, "feature", "pull_request", "completed"),
    ];
    let missing = codes(vec![check(10, 100, "completed")], Ok(runs), None);
    assert!(missing.contains(&"unknown_state".to_owned()), "{missing:?}");
}

#[test]
fn snapshot_workflow_unreadable_or_incomplete_is_unknown() {
    let check = || vec![check(10, 100, "completed")];
    let old = || run(10, 5, 100, "feature", "pull_request", "completed");
    for found in [
        codes(check(), Err("gh: Forbidden (HTTP 403)"), None),
        codes(check(), Ok(vec![old()]), Some(101)),
        codes(check(), Ok(vec![]), None),
    ] {
        assert!(found.contains(&"unknown_state".to_owned()), "{found:?}");
    }
}

#[test]
fn snapshot_workflow_rerun_waits_even_if_old_check_remains() {
    let mut rerun = run(10, 5, 100, "feature", "pull_request", "in_progress");
    rerun["run_attempt"] = json!(2);
    let found = codes(vec![check(10, 100, "completed")], Ok(vec![rerun]), None);
    assert!(found.contains(&"checks_pending".to_owned()), "{found:?}");
    let mut completed = run(10, 5, 100, "feature", "pull_request", "completed");
    completed["run_attempt"] = json!(2);
    let found = codes(vec![check(10, 100, "completed")], Ok(vec![completed]), None);
    assert!(found.contains(&"unknown_state".to_owned()), "{found:?}");
}

#[test]
fn snapshot_non_actions_check_does_not_read_workflows() {
    let mut other = check(10, 100, "completed");
    other["app"]["slug"] = json!("other");
    let found = codes(vec![other], Err("gh: Forbidden (HTTP 403)"), None);
    assert!(!found.contains(&"unknown_state".to_owned()), "{found:?}");
}

#[test]
fn snapshot_workflow_ambiguous_duplicate_names_and_missing_suite_are_unknown() {
    let checks = vec![check(10, 100, "completed"), check(20, 200, "completed")];
    let runs = vec![
        run(10, 5, 100, "feature", "pull_request", "completed"),
        run(20, 6, 200, "feature", "pull_request", "completed"),
    ];
    let found = codes(checks, Ok(runs), None);
    assert!(found.contains(&"unknown_state".to_owned()), "{found:?}");
    let mut missing = check(10, 100, "completed");
    missing["check_suite"] = serde_json::Value::Null;
    let found = codes(vec![missing], Ok(vec![]), None);
    assert!(found.contains(&"unknown_state".to_owned()), "{found:?}");
}

#[test]
fn snapshot_commit_status_remains_independent_of_actions() {
    let mut case = Case::recorded(2963);
    case.checks = json!({"total_count":0,"check_runs":[]}).to_string();
    case.status =
        json!({"total_count":1,"statuses":[{"context":"Required","state":"pending"}]}).to_string();
    let gh = case.gh().fail("taskrock.toml", "gh: Not Found (HTTP 404)");
    let (_, verdict) = status::verdict(&gh, &case.link()).expect("verdict");
    assert!(
        verdict
            .findings
            .iter()
            .any(|finding| finding.code.as_str() == "checks_pending")
    );
    assert!(
        !gh.calls()
            .iter()
            .any(|(call, _)| call.contains("actions/runs"))
    );
}

#[test]
fn snapshot_missing_app_or_newer_branch_is_unknown() {
    let mut unknown = check(10, 100, "completed");
    unknown["app"] = serde_json::Value::Null;
    let found = codes(vec![unknown], Ok(vec![]), None);
    assert!(found.contains(&"unknown_state".to_owned()), "{found:?}");
    let mut newer = run(20, 5, 200, "feature", "pull_request", "in_progress");
    newer["head_branch"] = serde_json::Value::Null;
    let found = codes(
        vec![check(10, 100, "completed")],
        Ok(vec![
            run(10, 5, 100, "feature", "pull_request", "completed"),
            newer,
        ]),
        None,
    );
    assert!(found.contains(&"unknown_state".to_owned()), "{found:?}");
}

fn completed_rerun(jobs: Result<serde_json::Value, &str>) -> Vec<String> {
    let mut case = Case::recorded(2963);
    case.checks =
        json!({"total_count":2,"check_runs":[check(10,100,"completed"),check(20,100,"completed")]})
            .to_string();
    case.status = json!({"total_count":0,"statuses":[]}).to_string();
    let mut rerun = run(10, 5, 100, "feature", "pull_request", "completed");
    rerun["run_attempt"] = json!(2);
    let actions = json!({"total_count":1,"workflow_runs":[rerun]}).to_string();
    let gh = case
        .gh()
        .fail("taskrock.toml", "gh: Not Found (HTTP 404)")
        .ok("actions/runs?", &actions);
    let gh = match jobs {
        Ok(jobs) => gh.ok("attempts/2/jobs", &jobs.to_string()),
        Err(error) => gh.fail("attempts/2/jobs", error),
    };
    let (_, verdict) = status::verdict(&gh, &case.link()).expect("verdict");
    verdict
        .findings
        .iter()
        .map(|finding| finding.code.as_str().to_owned())
        .collect()
}

#[test]
fn snapshot_completed_rerun_matches_attempt_job_check_url() {
    let good = json!({"total_count":1,"jobs":[{"name":"Required","check_run_url":"https://api.github.com/repos/tailrocks/velnor-new/check-runs/20"}]});
    let found = completed_rerun(Ok(good));
    assert!(!found.contains(&"unknown_state".to_owned()), "{found:?}");
    assert!(!found.contains(&"checks_pending".to_owned()), "{found:?}");
    for jobs in [
        json!({"total_count":0,"jobs":[]}),
        json!({"total_count":101,"jobs":[]}),
        json!({"total_count":101,"jobs":[{"name":"Required","check_run_url":"https://api.github.com/repos/tailrocks/velnor-new/check-runs/20"}]}),
        json!({"total_count":1,"jobs":[{"name":"Required","check_run_url":"bad"}]}),
        json!({"total_count":1,"jobs":[{"name":"Required","check_run_url":"https://api.github.com/repos/tailrocks/velnor-new/check-runs/10"}]}),
        json!({"total_count":2,"jobs":[{"name":"Required","check_run_url":"https://api.github.com/repos/tailrocks/velnor-new/check-runs/20"},{"name":"Required","check_run_url":"https://api.github.com/repos/tailrocks/velnor-new/check-runs/20"}]}),
    ] {
        let found = completed_rerun(Ok(jobs));
        assert!(found.contains(&"unknown_state".to_owned()), "{found:?}");
    }
    let found = completed_rerun(Err("gh: Forbidden (HTTP 403)"));
    assert!(found.contains(&"unknown_state".to_owned()), "{found:?}");
}

#[test]
fn snapshot_superseded_reruns_do_not_block_newer_success() {
    for state in ["completed", "in_progress"] {
        let mut old = run(10, 5, 100, "feature", "pull_request", state);
        old["run_attempt"] = json!(2);
        let new = run(20, 5, 200, "feature", "pull_request", "completed");
        let found = codes(
            vec![check(10, 100, "completed"), check(20, 200, "completed")],
            Ok(vec![old, new]),
            None,
        );
        assert!(!found.contains(&"unknown_state".to_owned()), "{found:?}");
        assert!(!found.contains(&"checks_pending".to_owned()), "{found:?}");
    }
}

#[test]
fn snapshot_readable_empty_rules_do_not_infer_optional_workflows() {
    let mut case = Case::recorded(2963);
    case.rules = Ok("[[]]".into());
    case.checks =
        json!({"total_count":2,"check_runs":[check(10,100,"completed"),check(20,200,"completed")]})
            .to_string();
    case.status = json!({"total_count":0,"statuses":[]}).to_string();
    let gh = case.gh().fail("taskrock.toml", "gh: Not Found (HTTP 404)");
    let (_, verdict) = status::verdict(&gh, &case.link()).expect("verdict");
    assert!(
        !verdict
            .findings
            .iter()
            .any(|finding| finding.code.as_str() == "unknown_state")
    );
    assert!(
        !gh.calls()
            .iter()
            .any(|(call, _)| call.contains("actions/runs"))
    );
}

#[test]
fn snapshot_pinned_app_excludes_other_apps_but_keeps_statuses() {
    let mut case = Case::recorded(2963);
    case.rules = Ok(json!([[{"type":"required_status_checks","parameters":{"required_status_checks":[{"context":"Required","integration_id":42}]}}]]).to_string());
    let mut other = check(10, 100, "completed");
    other["app"] = json!({"id":42,"slug":"external"});
    let mut actions = check(20, 200, "in_progress");
    actions["app"]["id"] = json!(15368);
    case.checks = json!({"total_count":2,"check_runs":[other,actions]}).to_string();
    case.status =
        json!({"total_count":1,"statuses":[{"context":"Required","state":"pending"}]}).to_string();
    let gh = case.gh().fail("taskrock.toml", "gh: Not Found (HTTP 404)");
    let (_, verdict) = status::verdict(&gh, &case.link()).expect("verdict");
    assert!(
        verdict
            .findings
            .iter()
            .any(|finding| finding.code.as_str() == "checks_pending"),
        "{:?}",
        verdict.findings
    );
    assert!(
        !gh.calls()
            .iter()
            .any(|(call, _)| call.contains("actions/runs"))
    );
}

#[test]
fn snapshot_rerun_job_url_accepts_repository_case_variations() {
    let jobs = json!({"total_count":1,"jobs":[{"name":"Required","check_run_url":"https://api.github.com/repos/TailRocks/Velnor-New/check-runs/20"}]});
    let found = completed_rerun(Ok(jobs));
    assert!(!found.contains(&"unknown_state".to_owned()), "{found:?}");
}

#[test]
fn snapshot_multiple_app_pins_are_independently_required() {
    let mut case = Case::recorded(2963);
    case.rules = Ok(json!([[{"type":"required_status_checks","parameters":{"required_status_checks":[{"context":"Required","integration_id":42},{"context":"Required","integration_id":43}]}}]]).to_string());
    let mut first = check(10, 100, "completed");
    first["app"] = json!({"id":42,"slug":"external"});
    let mut second = check(20, 200, "in_progress");
    second["app"] = json!({"id":43,"slug":"another"});
    case.checks = json!({"total_count":2,"check_runs":[first,second]}).to_string();
    case.status = json!({"total_count":0,"statuses":[]}).to_string();
    let gh = case.gh().fail("taskrock.toml", "gh: Not Found (HTTP 404)");
    let (_, verdict) = status::verdict(&gh, &case.link()).expect("verdict");
    assert!(
        verdict
            .findings
            .iter()
            .any(|finding| finding.code.as_str() == "checks_pending")
    );
}

#[test]
fn snapshot_pinned_app_with_missing_source_is_unknown() {
    let mut case = Case::recorded(2963);
    case.rules = Ok(json!([[{"type":"required_status_checks","parameters":{"required_status_checks":[{"context":"Required","integration_id":42}]}}]]).to_string());
    let mut other = check(10, 100, "completed");
    other["app"] = json!({"slug":"external"});
    case.checks = json!({"total_count":1,"check_runs":[other]}).to_string();
    case.status = json!({"total_count":0,"statuses":[]}).to_string();
    let gh = case.gh().fail("taskrock.toml", "gh: Not Found (HTTP 404)");
    let (_, verdict) = status::verdict(&gh, &case.link()).expect("verdict");
    assert!(
        verdict
            .findings
            .iter()
            .any(|finding| finding.code.as_str() == "unknown_state")
    );
}

mod review_tests;
