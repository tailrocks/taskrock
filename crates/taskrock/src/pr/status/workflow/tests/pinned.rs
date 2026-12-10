//! A required check that the rules pin to a GitHub App, judged from the reads up.

use super::*;

/// A check run of `Required` as `(id, app, conclusion)`. No app is a run with no app id; no
/// conclusion is a run in progress.
type Row = (u64, Option<u64>, Option<&'static str>);

fn row((id, app, conclusion): Row) -> Value {
    let status = if conclusion.is_some() {
        "completed"
    } else {
        "in_progress"
    };
    json!({"id":id,"name":"Required","status":status,"conclusion":conclusion,"app":{"slug":"other","id":app},"check_suite":{"id":900}})
}

/// The rules require `Required` once for each of `pins`.
fn rules(pins: &[Option<u64>]) -> Value {
    let required: Vec<_> = pins
        .iter()
        .map(|pin| json!({"context":"Required","integration_id":pin}))
        .collect();
    json!([[
        {"type":"required_status_checks","parameters":{"required_status_checks":required}},
        {"type":"pull_request","parameters":{"required_review_thread_resolution":true}}
    ]])
}

fn status_of(state: &str) -> String {
    json!({"total_count":1,"statuses":[{"context":"Required","state":state}]}).to_string()
}

/// The finding codes and the state, with the head's runs and statuses and the rules' pins.
fn judged(pins: &[Option<u64>], runs: &[Row], statuses: &str) -> (State, Vec<String>) {
    let gh = fake_rules(
        runs.iter().copied().map(row).collect(),
        Ok(rules(pins)),
        statuses,
        Err("unexpected"),
        false,
    );
    let verdict = status::verdict(&gh, &link()).expect("verdict").1;
    let codes = verdict.findings.iter().map(|f| f.code.as_str().to_owned());
    (verdict.state, codes.collect())
}

/// `judged` for a context pinned to the app 42, with no commit status.
fn app_42(runs: &[Row]) -> (State, Vec<String>) {
    judged(&[Some(42)], runs, empty_status())
}

fn ready() -> (State, Vec<String>) {
    (State::Ready, Vec::new())
}

fn waits(code: &str) -> (State, Vec<String>) {
    (State::Waiting, vec![code.to_owned()])
}

fn failed() -> (State, Vec<String>) {
    (State::Blocked, vec!["check_failed".to_owned()])
}

const OK: Option<&str> = Some("success");
const BAD: Option<&str> = Some("failure");
const SKIP: Option<&str> = Some("skipped");

#[test]
fn snapshot_a_pinned_check_ignores_the_runs_of_other_apps() {
    for other in [OK, BAD, SKIP, None] {
        let runs = [(1, Some(42), OK), (2, Some(7), other)];
        assert_eq!(app_42(&runs), ready(), "{other:?}");
    }
}

#[test]
fn snapshot_a_failed_pinned_run_is_check_failed_whatever_other_apps_say() {
    for other in [SKIP, OK, Some("neutral")] {
        let runs = [(1, Some(42), BAD), (2, Some(7), other)];
        assert_eq!(app_42(&runs), failed(), "{other:?}");
    }
}

#[test]
fn snapshot_a_running_pinned_run_is_checks_pending_not_wrong_app() {
    let runs = [(1, Some(42), None), (2, Some(7), OK)];
    assert_eq!(app_42(&runs), waits("checks_pending"));
}

#[test]
fn snapshot_the_newest_run_of_the_pinned_app_counts() {
    assert_eq!(app_42(&[(1, Some(42), OK), (2, Some(42), BAD)]), failed());
    assert_eq!(app_42(&[(1, Some(42), BAD), (2, Some(42), OK)]), ready());
}

#[test]
fn snapshot_a_pass_that_is_not_from_the_pinned_app_waits() {
    for (app, conclusion) in [
        (Some(7), OK),
        (Some(7), SKIP),
        (Some(7), Some("neutral")),
        (None, OK),
    ] {
        let runs = [(1, app, conclusion)];
        assert_eq!(
            app_42(&runs),
            waits("required_check_wrong_app"),
            "{app:?} {conclusion:?}"
        );
    }
}

#[test]
fn snapshot_a_commit_status_never_satisfies_a_pin() {
    let verdict = judged(&[Some(42)], &[], &status_of("success"));
    assert_eq!(verdict, waits("required_check_wrong_app"));
}

#[test]
fn snapshot_a_failing_or_pending_commit_status_counts_against_a_pinned_pass() {
    let runs = [(1, Some(42), OK)];
    let verdict = judged(&[Some(42)], &runs, &status_of("failure"));
    assert_eq!(verdict, failed());
    let verdict = judged(&[Some(42)], &runs, &status_of("pending"));
    assert_eq!(verdict, waits("checks_pending"));
}

#[test]
fn snapshot_a_missing_pinned_run_with_no_pass_is_checks_pending() {
    assert_eq!(app_42(&[]), waits("checks_pending"));
    assert_eq!(app_42(&[(1, Some(7), BAD)]), waits("checks_pending"));
}

#[test]
fn snapshot_every_pinned_app_must_have_a_run() {
    let pins = [Some(42), Some(43)];
    let verdict = judged(&pins, &[(1, Some(42), OK)], empty_status());
    assert_eq!(verdict, waits("required_check_wrong_app"));
    let runs = [(1, Some(42), OK), (2, Some(43), OK)];
    assert_eq!(judged(&pins, &runs, empty_status()), ready());
}

#[test]
fn snapshot_a_second_rule_with_no_pin_still_counts_the_newest_run() {
    let runs = [(1, Some(42), OK), (2, Some(7), BAD)];
    let verdict = judged(&[Some(42), None], &runs, empty_status());
    assert_eq!(verdict, failed());
}

#[test]
fn snapshot_the_veto_follows_the_pinned_run_not_a_newer_one_of_another_app() {
    let mut pinned = check(10, 100, "github-actions", "success");
    pinned["app"]["id"] = json!(15368);
    let gh = fake_rules(
        vec![pinned, row((20, Some(7), OK))],
        Ok(rules(&[Some(15368)])),
        empty_status(),
        Ok(workflows(vec![
            run(10, 100, "pull_request", "completed"),
            run(20, 200, "pull_request", "in_progress"),
        ])),
        false,
    );
    assert_eq!(codes(&gh), ["checks_pending"]);
}
