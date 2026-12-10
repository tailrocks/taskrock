//! One test per wait code, and the Codex rules.

use super::{HEAD, State, check, codes, evaluate, judge, link, ready};
use crate::config::{self, Config};
use crate::pr::snapshot::{CheckSource, CodexFact, QueueEntry};

/// The default config, with the Codex connector named for the repository of `link()`.
fn codex_repo(name: &str) -> Config {
    let mut config = config::default();
    config.review.codex = vec![name.into()];
    config
}

fn codex(code_sha: &str, code: &str, security_sha: &str, security: &str) -> CodexFact {
    CodexFact {
        code_sha: code_sha.into(),
        code_status: code.into(),
        security_sha: security_sha.into(),
        security_status: security.into(),
    }
}

#[test]
fn evaluate_mergeability_pending_when_github_has_not_decided() {
    let mut snapshot = ready();
    snapshot.mergeable = None;
    assert_eq!(codes(&judge(&snapshot)), ["mergeability_pending"]);
}

#[test]
fn evaluate_checks_pending_for_a_required_name_with_no_fact() {
    let mut snapshot = ready();
    snapshot.checks.clear();
    let verdict = judge(&snapshot);
    assert_eq!(codes(&verdict), ["checks_pending"]);
    assert_eq!(verdict.findings[0].items, ["Required"]);
}

#[test]
fn evaluate_checks_pending_for_a_check_that_is_not_completed() {
    let mut snapshot = ready();
    snapshot.checks = vec![crate::pr::snapshot::CheckFact {
        name: "Required".into(),
        completed: false,
        conclusion: None,
    }];
    assert_eq!(codes(&judge(&snapshot)), ["checks_pending"]);
}

fn source(id: u64, app: u64, conclusion: &str) -> CheckSource {
    CheckSource {
        id,
        name: "Required".into(),
        app_slug: None,
        app_id: Some(app),
        suite_id: None,
        completed: true,
        conclusion: Some(conclusion.into()),
    }
}

#[test]
fn evaluate_the_pinned_app_is_judged_by_its_own_newest_run() {
    let mut snapshot = ready();
    snapshot.required_check_apps[0].integration_id = Some(42);
    for (conclusion, findings) in [
        ("success", 0),
        ("neutral", 0),
        ("skipped", 0),
        ("failure", 1),
    ] {
        snapshot.check_sources = vec![
            source(1, 42, "success"),
            source(2, 42, conclusion),
            source(3, 7, "success"),
        ];
        assert_eq!(judge(&snapshot).findings.len(), findings, "{conclusion}");
    }
}

#[test]
fn evaluate_a_required_check_from_a_different_pinned_app_waits() {
    let mut snapshot = ready();
    snapshot.required_check_apps[0].integration_id = Some(42);
    snapshot.check_sources = vec![source(1, 7, "success")];
    let verdict = judge(&snapshot);
    assert_eq!(codes(&verdict), ["required_check_wrong_app"]);
    assert!(verdict.findings[0].detail.contains("Required"));
    assert!(verdict.findings[0].detail.contains('7'));
    assert!(verdict.findings[0].detail.contains("42"));
    assert_eq!(verdict.findings[0].code.owner(), "ci");
}

#[test]
fn evaluate_a_required_check_from_the_pinned_app_has_no_finding() {
    let mut snapshot = ready();
    snapshot.required_check_apps[0].integration_id = Some(42);
    snapshot.check_sources = vec![source(1, 42, "success")];
    assert_eq!(judge(&snapshot).findings, []);
}

#[test]
fn evaluate_a_required_check_with_an_unknown_app_keeps_existing_behavior() {
    let mut snapshot = ready();
    snapshot.required_check_apps[0].integration_id = Some(42);
    snapshot.check_sources = vec![source(1, 7, "success")];
    snapshot.check_sources[0].app_id = None;
    assert_eq!(judge(&snapshot).findings, []);
    snapshot.check_sources[0].app_id = Some(7);
    snapshot.required_check_apps[0].integration_id = None;
    assert_eq!(judge(&snapshot).findings, []);
}

#[test]
fn evaluate_a_check_that_is_not_required_is_not_judged() {
    let mut snapshot = ready();
    snapshot.checks.push(check("Extra", Some("failure")));
    assert_eq!(judge(&snapshot).findings, []);
}

#[test]
fn evaluate_bot_review_pending_while_codex_runs() {
    let mut snapshot = ready();
    snapshot.codex = Some(codex(HEAD, "completed", HEAD, "running"));
    let verdict = evaluate(&snapshot, &codex_repo("r"), &link());
    assert_eq!(codes(&verdict), ["bot_review_pending"]);
    assert_eq!(
        verdict.next,
        "wait for the Codex code and security review of 1234567"
    );
}

#[test]
fn evaluate_null_security_review_as_pending_when_codex_is_configured() {
    let mut case = crate::pr::snapshot::case_tests::Case::recorded(3033);
    case.comments =
        include_str!("../../../../../fixtures/pr/comments-codex-security-unrun.json").to_owned();
    let snapshot = crate::pr::snapshot::read(&case.gh(), &case.link()).expect("snapshot reads");
    assert!(snapshot.problems.is_empty(), "{:?}", snapshot.problems);
    let verdict = evaluate(&snapshot, &codex_repo("velnor-new"), &case.link());
    assert!(codes(&verdict).contains(&"bot_review_pending"));
}

#[test]
fn evaluate_null_codex_commit_sha_as_pending_for_the_current_head() {
    let mut case = crate::pr::snapshot::case_tests::Case::recorded(3033);
    case.comments = case.comments.replacen(
        r#"\"commit_sha\":\"75c6f1aca47e653f7c77fee6c016bde2ff679a32\""#,
        r#"\"commit_sha\":null"#,
        1,
    );
    let snapshot = crate::pr::snapshot::read(&case.gh(), &case.link()).expect("snapshot reads");
    assert!(snapshot.problems.is_empty(), "{:?}", snapshot.problems);
    let verdict = evaluate(&snapshot, &codex_repo("velnor-new"), &case.link());
    assert!(codes(&verdict).contains(&"bot_review_pending"));
    assert!(!codes(&verdict).contains(&"unknown_state"));
}

#[test]
fn evaluate_bot_review_pending_when_codex_reviewed_another_head() {
    let mut snapshot = ready();
    let old = "f".repeat(40);
    snapshot.codex = Some(codex(HEAD, "completed", &old, "completed"));
    assert_eq!(
        codes(&evaluate(&snapshot, &codex_repo("r"), &link())),
        ["bot_review_pending"]
    );
    snapshot.codex = Some(codex(&old, "completed", HEAD, "completed"));
    assert_eq!(
        codes(&evaluate(&snapshot, &codex_repo("r"), &link())),
        ["bot_review_pending"]
    );
}

#[test]
fn evaluate_a_completed_codex_review_of_the_head_gives_nothing() {
    let mut snapshot = ready();
    snapshot.codex = Some(codex(HEAD, "completed", HEAD, "completed"));
    assert_eq!(judge(&snapshot).findings, []);
}

#[test]
fn evaluate_a_failed_exact_head_codex_review_blocks_when_required() {
    let mut snapshot = ready();
    snapshot.codex = Some(codex(HEAD, "failed", HEAD, "completed"));
    let verdict = evaluate(&snapshot, &codex_repo("r"), &link());
    assert_eq!(codes(&verdict), ["bot_review_failed"]);
    assert_eq!(verdict.state, State::Blocked);
    assert_eq!(
        verdict.next,
        "owner: inspect the failed Codex review and decide how to proceed"
    );
}

#[test]
fn evaluate_a_failed_review_with_another_running_review_only_blocks() {
    let mut snapshot = ready();
    snapshot.codex = Some(codex(HEAD, "failed", HEAD, "running"));
    let verdict = evaluate(&snapshot, &codex_repo("r"), &link());
    assert_eq!(codes(&verdict), ["bot_review_failed"]);
    assert_eq!(verdict.state, State::Blocked);
}

#[test]
fn evaluate_a_running_codex_review_does_not_gate_when_disabled() {
    let mut snapshot = ready();
    snapshot.codex = Some(codex(HEAD, "running", HEAD, "completed"));
    assert_eq!(judge(&snapshot).findings, []);
}

#[test]
fn evaluate_an_unknown_codex_review_status_fails() {
    let mut snapshot = ready();
    snapshot.codex = Some(codex(HEAD, "queued", HEAD, "completed"));
    let verdict = evaluate(&snapshot, &codex_repo("r"), &link());
    assert_eq!(codes(&verdict), ["bot_review_failed"]);
    assert!(verdict.findings[0].detail.contains("queued"));
}

#[test]
fn evaluate_a_failed_exact_head_codex_review_does_not_gate_when_disabled() {
    let mut snapshot = ready();
    snapshot.codex = Some(codex(HEAD, "failed", HEAD, "completed"));
    let verdict = judge(&snapshot);
    assert_eq!(verdict.findings, []);
    assert_eq!(verdict.state, State::Ready);
}

#[test]
fn evaluate_a_failed_codex_review_of_another_head_stays_pending() {
    let mut snapshot = ready();
    let old = "f".repeat(40);
    snapshot.codex = Some(codex(&old, "failed", &old, "failed"));
    let verdict = evaluate(&snapshot, &codex_repo("r"), &link());
    assert_eq!(codes(&verdict), ["bot_review_pending"]);
    assert_eq!(verdict.state, State::Waiting);
}

#[test]
fn evaluate_no_codex_comment_in_a_listed_repository_is_bot_review_pending() {
    let snapshot = ready();
    let verdict = evaluate(&snapshot, &codex_repo("r"), &link());
    assert_eq!(codes(&verdict), ["bot_review_pending"]);
    assert_eq!(
        verdict.next,
        "wait for the Codex code and security review of 1234567"
    );
    let verdict = evaluate(&snapshot, &codex_repo("R"), &link());
    assert_eq!(codes(&verdict), ["bot_review_pending"]);
}

#[test]
fn evaluate_no_codex_comment_in_an_unlisted_repository_gives_nothing() {
    let snapshot = ready();
    assert_eq!(judge(&snapshot).findings, []);
    let verdict = evaluate(&snapshot, &codex_repo("other"), &link());
    assert_eq!(verdict.findings, []);
}

#[test]
fn evaluate_no_codex_comment_on_a_draft_gives_only_the_draft() {
    let mut snapshot = ready();
    snapshot.draft = true;
    let verdict = evaluate(&snapshot, &codex_repo("r"), &link());
    assert_eq!(codes(&verdict), ["draft"]);
}

#[test]
fn evaluate_a_completed_codex_review_in_a_listed_repository_gives_nothing() {
    let mut snapshot = ready();
    snapshot.codex = Some(codex(HEAD, "completed", HEAD, "completed"));
    assert_eq!(evaluate(&snapshot, &codex_repo("r"), &link()).findings, []);
}

#[test]
fn evaluate_queued_when_the_pull_request_is_in_the_queue() {
    let mut snapshot = ready();
    snapshot.queue.entry = Some(QueueEntry {
        state: "AWAITING_CHECKS".into(),
        position: Some(1),
    });
    assert_eq!(codes(&judge(&snapshot)), ["queued"]);
}

#[test]
fn evaluate_bot_review_pending_while_the_code_review_runs() {
    let mut snapshot = ready();
    snapshot.codex = Some(codex(HEAD, "running", HEAD, "completed"));
    assert_eq!(
        codes(&evaluate(&snapshot, &codex_repo("r"), &link())),
        ["bot_review_pending"]
    );
}

#[test]
fn evaluate_checks_pending_when_no_required_check_is_readable_and_none_has_started() {
    let mut snapshot = ready();
    snapshot.required_checks.clear();
    snapshot.checks.clear();
    let verdict = judge(&snapshot);
    assert_eq!(codes(&verdict), ["checks_pending"]);
    assert_eq!(
        verdict.findings[0].detail,
        "No check has started on the head yet."
    );
    assert_eq!(verdict.state, State::Waiting);
}

#[test]
fn evaluate_one_completed_check_is_enough_when_no_required_check_is_readable() {
    let mut snapshot = ready();
    snapshot.required_checks.clear();
    snapshot.checks = vec![check("Any", Some("success"))];
    assert_eq!(judge(&snapshot).findings, []);
}

#[test]
fn evaluate_readable_required_checks_keep_their_rule_when_other_checks_exist() {
    let mut snapshot = ready();
    snapshot.checks = vec![check("Extra", Some("success"))];
    let verdict = judge(&snapshot);
    assert_eq!(codes(&verdict), ["checks_pending"]);
    assert_eq!(verdict.findings[0].items, ["Required"]);
}

#[test]
fn evaluate_checks_pending_while_the_only_check_runs_and_no_required_check_is_readable() {
    let mut snapshot = ready();
    snapshot.required_checks.clear();
    snapshot.checks = vec![crate::pr::snapshot::CheckFact {
        name: "Build".into(),
        completed: false,
        conclusion: None,
    }];
    let verdict = judge(&snapshot);
    assert_eq!(codes(&verdict), ["checks_pending"]);
    assert_eq!(verdict.state, State::Waiting);
    assert_eq!(verdict.findings[0].items, ["Build"]);
}
