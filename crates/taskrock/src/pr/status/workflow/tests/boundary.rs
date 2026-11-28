use super::*;

#[test]
fn snapshot_unreadable_rules_keep_baseline_fallback() {
    let gh = fake_rules(
        vec![check(10, 100, "github-actions", "success")],
        Err("gh: Forbidden (HTTP 403)"),
        empty_status(),
        Err("unexpected"),
        false,
    );
    assert_eq!(state(&gh), State::Ready);
    assert!(
        !gh.calls()
            .iter()
            .any(|(call, _)| call.contains("actions/runs"))
    );
}

#[test]
fn snapshot_unrelated_pinned_app_does_not_infer_workflow() {
    let mut check = check(10, 100, "github-actions", "success");
    check["app"]["id"] = json!(9);
    let rule = json!([[{"type":"required_status_checks","parameters":{"required_status_checks":[{"context":"Required","integration_id":42}]}}]]);
    let gh = fake_rules(
        vec![check],
        Ok(rule),
        empty_status(),
        Err("unexpected"),
        false,
    );
    assert_eq!(state(&gh), State::Ready);
    assert!(
        !gh.calls()
            .iter()
            .any(|(call, _)| call.contains("actions/runs"))
    );
}

#[test]
fn snapshot_unknown_newer_branch_cannot_clear_gate() {
    let mut newer = run(20, 200, "pull_request", "in_progress");
    newer["head_branch"] = Value::Null;
    let gh = scene(vec![run(10, 100, "pull_request", "completed"), newer]);
    assert!(codes(&gh).contains(&"unknown_state".to_owned()));
}

#[test]
fn snapshot_pull_request_target_matches_only_its_exact_event() {
    let old = run(10, 100, "pull_request_target", "completed");
    let gh = scene(vec![
        old.clone(),
        run(20, 200, "pull_request_target", "in_progress"),
    ]);
    assert_eq!(state(&gh), State::Waiting);
    let gh = scene(vec![old, run(20, 200, "pull_request", "in_progress")]);
    assert_eq!(state(&gh), State::Ready);
}

#[test]
fn snapshot_emitted_newer_check_even_with_lower_id_keeps_baseline() {
    let gh = fake(
        vec![
            check(40, 100, "github-actions", "success"),
            check(20, 200, "github-actions", "success"),
        ],
        true,
        empty_status(),
        Ok(workflows(vec![
            run(10, 100, "pull_request", "completed"),
            run(20, 200, "pull_request", "in_progress"),
        ])),
        false,
    );
    assert_eq!(state(&gh), State::Ready);
}

#[test]
fn snapshot_manual_success_over_failed_pr_check_is_unknown() {
    let checks = vec![
        check(10, 100, "github-actions", "failure"),
        check(20, 200, "github-actions", "success"),
    ];
    let runs = vec![
        run(10, 100, "pull_request", "completed"),
        run(20, 200, "workflow_dispatch", "completed"),
    ];
    let gh = fake(checks, true, empty_status(), Ok(workflows(runs)), false);
    assert!(codes(&gh).contains(&"unknown_state".to_owned()));
}

#[test]
fn snapshot_manual_check_from_other_branch_is_unknown() {
    let checks = vec![
        check(10, 100, "github-actions", "failure"),
        check(20, 200, "github-actions", "success"),
    ];
    let mut manual = run(20, 200, "workflow_dispatch", "completed");
    manual["head_branch"] = json!("other");
    let gh = fake(
        checks,
        true,
        empty_status(),
        Ok(workflows(vec![
            run(10, 100, "pull_request", "completed"),
            manual,
        ])),
        false,
    );
    assert!(codes(&gh).contains(&"unknown_state".to_owned()));
}

#[test]
fn snapshot_duplicate_suite_mapping_is_unknown() {
    let first = run(10, 100, "pull_request", "completed");
    let second = run(20, 100, "pull_request", "completed");
    let gh = scene(vec![first, second]);
    assert!(codes(&gh).contains(&"unknown_state".to_owned()));
}

struct Partial<'a>(&'a FakeGh);
impl crate::gh::Gh for Partial<'_> {
    fn run(&self, args: &[&str], input: Option<&str>) -> Result<String, crate::error::Error> {
        let body = self.0.run(args, input)?;
        if args.iter().any(|arg| arg.contains("/check-runs?")) {
            let mut value: Value = serde_json::from_str(&body)
                .map_err(|e| crate::error::Error::Json(e.to_string()))?;
            value["total_count"] = json!(2);
            Ok(value.to_string())
        } else {
            Ok(body)
        }
    }
}

#[test]
fn snapshot_partial_short_check_response_is_unknown() {
    let gh = scene(vec![run(10, 100, "pull_request", "completed")]);
    let (_, verdict) = status::verdict(&Partial(&gh), &link()).expect("verdict");
    assert!(
        verdict
            .findings
            .iter()
            .any(|finding| finding.code.as_str() == "unknown_state"),
        "{:?}",
        verdict.findings
    );
}
