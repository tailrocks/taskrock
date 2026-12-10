use super::*;

#[test]
fn snapshot_historical_pending_waits_and_merge_makes_no_write() {
    let runs = vec![
        run(10, 100, "pull_request", "completed"),
        run(20, 200, "pull_request", "in_progress"),
    ];
    let gh = scene(runs.clone());
    assert_eq!(state(&gh), State::Waiting);
    let gh = scene(runs);
    assert_eq!(
        crate::pr::merge::run(&gh, &link(), false).expect("merge"),
        crate::pr::EXIT_WAITING
    );
    assert!(
        !gh.calls()
            .iter()
            .any(|(args, input)| (args.contains(" -X ") && input.is_some())
                || input.as_ref().is_some_and(|body| body.contains("mutation"))),
        "{:?}",
        gh.calls()
    );
}

#[test]
fn snapshot_manual_only_or_manual_replacing_failed_pr_is_unknown() {
    for checks in [
        vec![check(20, 200, "github-actions", "success")],
        vec![
            check(10, 100, "github-actions", "failure"),
            check(20, 200, "github-actions", "success"),
        ],
    ] {
        let gh = fake(
            checks,
            true,
            empty_status(),
            Ok(workflows(vec![
                run(10, 100, "pull_request", "completed"),
                run(20, 200, "workflow_dispatch", "completed"),
            ])),
            false,
        );
        assert!(codes(&gh).contains(&"unknown_state".to_owned()));
    }
}

#[test]
fn snapshot_emitted_new_check_keeps_baseline_ready() {
    let gh = fake(
        vec![
            check(10, 100, "github-actions", "success"),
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
fn snapshot_unrelated_workflow_branch_event_or_head_does_not_wait() {
    for field in ["workflow_id", "head_branch", "event", "head_sha"] {
        let mut newer = run(20, 200, "pull_request", "in_progress");
        newer[field] = match field {
            "workflow_id" => json!(6),
            "head_branch" => json!("other"),
            "event" => json!("push"),
            _ => json!(OTHER),
        };
        let gh = scene(vec![run(10, 100, "pull_request", "completed"), newer]);
        assert_eq!(state(&gh), State::Ready, "{field}");
    }
}

#[test]
fn snapshot_unrelated_app_status_and_empty_rules_keep_baseline() {
    for gh in [
        fake(
            vec![check(10, 100, "other", "success")],
            true,
            empty_status(),
            Err("unexpected"),
            false,
        ),
        fake(
            vec![],
            true,
            r#"{"total_count":1,"statuses":[{"context":"Required","state":"success"}]}"#,
            Err("unexpected"),
            false,
        ),
        fake(
            vec![check(10, 100, "github-actions", "success")],
            false,
            empty_status(),
            Err("unexpected"),
            false,
        ),
    ] {
        assert_eq!(state(&gh), State::Ready);
        assert!(
            !gh.calls()
                .iter()
                .any(|(call, _)| call.contains("actions/runs"))
        );
    }
}

#[test]
fn snapshot_unreadable_workflows_missing_mapping_and_truncation_are_unknown() {
    let checks = vec![check(10, 100, "github-actions", "success")];
    let truncated =
        json!({"total_count":101,"workflow_runs":[run(10,100,"pull_request","completed")]});
    for response in [
        Err("gh: Forbidden (HTTP 403)"),
        Ok(workflows(vec![])),
        Ok(truncated),
    ] {
        assert!(
            codes(&fake(checks.clone(), true, empty_status(), response, false))
                .contains(&"unknown_state".to_owned())
        );
    }
}

#[test]
fn snapshot_non_ready_baseline_does_not_query_actions() {
    let gh = fake(
        vec![check(10, 100, "github-actions", "success")],
        true,
        empty_status(),
        Err("unexpected"),
        true,
    );
    assert_eq!(state(&gh), State::Blocked);
    assert!(
        !gh.calls()
            .iter()
            .any(|(call, _)| call.contains("actions/runs"))
    );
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
