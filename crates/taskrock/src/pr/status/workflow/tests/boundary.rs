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

#[test]
fn snapshot_other_fork_does_not_block_even_without_branch() {
    for branch in [json!("feature"), Value::Null] {
        let mut newer = run(20, 200, "pull_request", "in_progress");
        newer["head_repository"]["full_name"] = json!("another/fork");
        newer["head_branch"] = branch;
        let gh = scene(vec![run(10, 100, "pull_request", "completed"), newer]);
        assert_eq!(state(&gh), State::Ready);
    }
}

#[test]
fn snapshot_missing_lineage_repository_is_unknown() {
    for missing_old in [true, false] {
        let mut old = run(10, 100, "pull_request", "completed");
        let mut newer = run(20, 200, "pull_request", "in_progress");
        if missing_old {
            old["head_repository"] = Value::Null;
        } else {
            newer["head_repository"] = Value::Null;
        }
        let gh = scene(vec![old, newer]);
        assert!(codes(&gh).contains(&"unknown_state".to_owned()));
    }
}

#[test]
fn snapshot_repository_names_match_case_insensitively() {
    let mut newer = run(20, 200, "pull_request", "in_progress");
    newer["head_repository"]["full_name"] = json!("Tailrocks/Taskrock");
    let gh = scene(vec![run(10, 100, "pull_request", "completed"), newer]);
    assert_eq!(state(&gh), State::Waiting);
}

struct ForkPull<'a>(&'a FakeGh);
impl crate::gh::Gh for ForkPull<'_> {
    fn run(&self, args: &[&str], input: Option<&str>) -> Result<String, crate::error::Error> {
        let body = self.0.run(args, input)?;
        if args.iter().any(|arg| arg.ends_with("/pulls/5")) {
            let mut value: Value = serde_json::from_str(&body)
                .map_err(|e| crate::error::Error::Json(e.to_string()))?;
            value["head"]["repo"]["full_name"] = json!("author/fork");
            Ok(value.to_string())
        } else {
            Ok(body)
        }
    }
}

#[test]
fn snapshot_fork_pr_matches_its_head_repository() {
    let mut old = run(10, 100, "pull_request", "completed");
    old["head_repository"]["full_name"] = json!("author/fork");
    let mut newer = run(20, 200, "pull_request", "in_progress");
    newer["head_repository"]["full_name"] = json!("author/fork");
    let gh = scene(vec![old, newer]);
    let (_, verdict) = status::verdict(&ForkPull(&gh), &link()).expect("verdict");
    assert_eq!(verdict.state, State::Waiting);
    assert!(
        verdict
            .findings
            .iter()
            .any(|f| f.code.as_str() == "checks_pending")
    );
    assert!(
        !verdict
            .findings
            .iter()
            .any(|f| f.code.as_str() == "unknown_state")
    );
}

#[test]
fn snapshot_missing_repository_on_completed_or_emitted_run_keeps_baseline() {
    for (status, emitted) in [("completed", false), ("in_progress", true)] {
        let mut newer = run(20, 200, "pull_request", status);
        newer["head_repository"] = Value::Null;
        let mut checks = vec![check(40, 100, "github-actions", "success")];
        if emitted {
            checks.push(check(20, 200, "github-actions", "success"));
        }
        let gh = fake(
            checks,
            true,
            empty_status(),
            Ok(workflows(vec![
                run(10, 100, "pull_request", "completed"),
                newer,
            ])),
            false,
        );
        assert_eq!(state(&gh), State::Ready, "{status}, emitted={emitted}");
    }
}

#[test]
fn snapshot_missing_branch_on_completed_or_emitted_run_keeps_baseline() {
    for (status, emitted) in [("completed", false), ("in_progress", true)] {
        let mut newer = run(20, 200, "pull_request", status);
        newer["head_branch"] = Value::Null;
        let mut checks = vec![check(40, 100, "github-actions", "success")];
        if emitted {
            checks.push(check(20, 200, "github-actions", "success"));
        }
        let gh = fake(
            checks,
            true,
            empty_status(),
            Ok(workflows(vec![
                run(10, 100, "pull_request", "completed"),
                newer,
            ])),
            false,
        );
        assert_eq!(state(&gh), State::Ready, "{status}, emitted={emitted}");
    }
}

#[test]
fn snapshot_other_event_missing_repository_or_branch_keeps_baseline() {
    for field in ["head_repository", "head_branch"] {
        let mut old = run(10, 100, "push", "completed");
        old[field] = Value::Null;
        let gh = scene(vec![old]);
        assert_eq!(state(&gh), State::Ready, "{field}");
    }
}

/// Check runs of `Required` as `(id, app)`, with the rules pinning the app 42.
fn pinned(runs: &[(u64, u64)]) -> FakeGh {
    let checks = runs
        .iter()
        .map(|&(id, app)| {
            let mut check = check(id, 100, "other", "success");
            check["app"]["id"] = json!(app);
            check
        })
        .collect();
    let rule = json!([[{"type":"required_status_checks","parameters":{"required_status_checks":[{"context":"Required","integration_id":42}]}}]]);
    fake_rules(checks, Ok(rule), empty_status(), Err("unexpected"), false)
}

#[test]
fn snapshot_newer_run_of_another_app_does_not_hide_the_pinned_app() {
    assert_eq!(state(&pinned(&[(10, 42), (20, 7)])), State::Ready);
}

#[test]
fn snapshot_only_another_app_than_the_pinned_one_waits() {
    assert_eq!(codes(&pinned(&[(20, 7)])), ["required_check_wrong_app"]);
}
