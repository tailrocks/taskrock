use super::*;
use crate::pr::snapshot::{PullSnapshot, PullState, VerdictFact};
use crate::pr::status::evaluate::{State, evaluate};

fn ready_state(mut snapshot: PullSnapshot, link: &crate::link::PullLink) -> State {
    snapshot.state = PullState::Open;
    snapshot.draft = false;
    snapshot.body = "Closes #5".into();
    snapshot.base_ref = "main".into();
    snapshot.default_branch = "main".into();
    snapshot.head_ref = "feat/issue-5".into();
    snapshot.mergeable = Some(true);
    snapshot.mergeable_state = "clean".into();
    snapshot.threads.clear();
    snapshot.threads_unread.clear();
    snapshot.codex = None;
    snapshot.verdicts = vec![VerdictFact {
        pass: true,
        head: snapshot.head_sha.clone(),
        at: "2026-01-01T00:00:00Z".into(),
    }];
    evaluate(&snapshot, &crate::config::default(), link).state
}

#[test]
fn snapshot_unreadable_rules_still_inspect_actions() {
    let mut case = Case::recorded(2963);
    case.rules = Err("gh: Forbidden (HTTP 403)".into());
    case.checks = json!({"total_count":1,"check_runs":[check(10,100,"completed")]}).to_string();
    case.status = json!({"total_count":0,"statuses":[]}).to_string();
    let gh = case.gh().fail("actions/runs", "gh: Forbidden (HTTP 403)");
    let snapshot = crate::pr::snapshot::read(&gh, &case.link()).expect("snapshot");
    assert!(
        snapshot
            .problems
            .iter()
            .any(|p| p.contains("Actions workflow runs")),
        "{:?}",
        snapshot.problems
    );
}

#[test]
fn snapshot_actions_api_error_is_unknown() {
    let found = codes(
        vec![check(10, 100, "completed")],
        Err("gh: Forbidden (HTTP 403)"),
        None,
    );
    assert!(found.contains(&"unknown_state".to_owned()), "{found:?}");
}

#[test]
fn snapshot_attempt_jobs_api_error_is_unknown() {
    let found = completed_rerun(Err("gh: Forbidden (HTTP 403)"));
    assert!(found.contains(&"unknown_state".to_owned()), "{found:?}");
}

#[test]
fn snapshot_attempt_missing_job_is_unknown() {
    let found = completed_rerun(Ok(json!({"total_count":0,"jobs":[]})));
    assert!(found.contains(&"unknown_state".to_owned()), "{found:?}");
}

#[test]
fn snapshot_attempt_duplicate_job_is_unknown() {
    let job = json!({"name":"Required","check_run_url":"https://api.github.com/repos/tailrocks/velnor-new/check-runs/20"});
    let found = completed_rerun(Ok(json!({"total_count":2,"jobs":[job.clone(),job]})));
    assert!(found.contains(&"unknown_state".to_owned()), "{found:?}");
}

#[test]
fn snapshot_attempt_malformed_url_is_unknown() {
    let found = completed_rerun(Ok(
        json!({"total_count":1,"jobs":[{"name":"Required","check_run_url":"bad"}]}),
    ));
    assert!(found.contains(&"unknown_state".to_owned()), "{found:?}");
}

#[test]
fn snapshot_attempt_mismatched_check_id_is_unknown() {
    let found = completed_rerun(Ok(
        json!({"total_count":1,"jobs":[{"name":"Required","check_run_url":"https://api.github.com/repos/tailrocks/velnor-new/check-runs/10"}]}),
    ));
    assert!(found.contains(&"unknown_state".to_owned()), "{found:?}");
}

#[test]
fn snapshot_multiple_pins_cannot_be_satisfied_by_one_unverified_status() {
    let mut case = Case::recorded(2963);
    case.rules = Ok(json!([[{"type":"required_status_checks","parameters":{"required_status_checks":[{"context":"Required","integration_id":42},{"context":"Required","integration_id":43}]}}]]).to_string());
    case.checks = json!({"total_count":0,"check_runs":[]}).to_string();
    case.status =
        json!({"total_count":1,"statuses":[{"context":"Required","state":"success"}]}).to_string();
    let snapshot = crate::pr::snapshot::read(&case.gh(), &case.link()).expect("snapshot");
    assert_eq!(ready_state(snapshot, &case.link()), State::Waiting);
}

#[test]
fn snapshot_wrong_app_pending_does_not_block_passing_pinned_check() {
    let mut case = Case::recorded(2963);
    case.rules = Ok(json!([[{"type":"required_status_checks","parameters":{"required_status_checks":[{"context":"Required","integration_id":42}]}}]]).to_string());
    let mut correct = check(10, 100, "completed");
    correct["app"] = json!({"id":42,"slug":"external"});
    let mut wrong = check(20, 200, "in_progress");
    wrong["app"]["id"] = json!(15368);
    case.checks = json!({"total_count":2,"check_runs":[correct,wrong]}).to_string();
    case.status = json!({"total_count":0,"statuses":[]}).to_string();
    let snapshot = crate::pr::snapshot::read(&case.gh(), &case.link()).expect("snapshot");
    assert_eq!(ready_state(snapshot, &case.link()), State::Ready);
}

#[test]
fn snapshot_newer_passing_suite_produces_ready() {
    let mut case = Case::recorded(2963);
    let mut old = check(40, 100, "completed");
    old["conclusion"] = json!("failure");
    case.checks = json!({"total_count":2,"check_runs":[old,check(20,200,"completed")]}).to_string();
    case.status = json!({"total_count":0,"statuses":[]}).to_string();
    let mut old_run = run(10, 5, 100, "feature", "pull_request", "completed");
    old_run["run_attempt"] = json!(2);
    let runs = json!({"total_count":2,"workflow_runs":[old_run,run(20,5,200,"feature","pull_request","completed")]}).to_string();
    let gh = case.gh().ok("actions/runs?", &runs);
    let snapshot = crate::pr::snapshot::read(&gh, &case.link()).expect("snapshot");
    assert_eq!(ready_state(snapshot, &case.link()), State::Ready);
}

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
