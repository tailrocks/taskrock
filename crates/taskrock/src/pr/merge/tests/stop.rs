//! The paths that write nothing, or that GitHub refuses.

use serde_json::json;

use super::{HEAD, Kind, OLD, Scene, run, writes};
use crate::error::Error;

fn nothing(gh: &crate::gh::FakeGh) {
    assert_eq!(writes(gh), Vec::<String>::new());
}

#[test]
fn merge_does_not_wait_for_unconfigured_codex() {
    let gh = Scene {
        codex_head: Some(OLD),
        ..Scene::ready()
    }
    .gh()
    .ok("pulls/5/merge", r#"{"sha":"abc1234","merged":true}"#);
    let done = run(&gh).expect("not ready");
    assert_eq!(done.code, 0);
    assert_eq!(done.report.outcome, super::super::Outcome::Merged);
    assert_eq!(
        writes(&gh),
        [
            "PUT repos/tailrocks/taskrock/pulls/5/merge {\"merge_method\":\"squash\",\"sha\":\"0123456789abcdef0123456789abcdef01234567\"}"
        ]
    );
}

#[test]
fn merge_of_a_blocked_pull_exits_20_and_writes_nothing() {
    let gh = Scene {
        passed: false,
        ..Scene::ready()
    }
    .gh();
    let done = run(&gh).expect("not ready");
    assert_eq!(done.code, 20);
    assert!(
        done.lines[0].contains("verdict_missing"),
        "{:?}",
        done.lines
    );
    nothing(&gh);
}

#[test]
fn merge_refuses_a_fork_and_writes_nothing() {
    let gh = Scene {
        kind: Kind::Fork,
        ..Scene::ready()
    }
    .gh();
    match run(&gh) {
        Err(Error::Refused(message)) => assert_eq!(message, "taskrock never merges a fork"),
        other => panic!("a fork is refused, got {:?}", other.map(|done| done.code)),
    }
    nothing(&gh);
}

#[test]
fn merge_exits_20_when_github_refuses_a_direct_merge() {
    for status in [405, 409, 422] {
        let stderr = format!("gh: Base branch was modified. (HTTP {status})");
        let gh = Scene::ready().gh().fail("pulls/5/merge", &stderr);
        let done = run(&gh).expect("refused");
        let line = format!("GitHub refused the merge: Base branch was modified. (HTTP {status})");
        assert_eq!(done.lines, std::slice::from_ref(&line));
        assert_eq!(done.refusal, Some(line));
        assert_eq!(done.code, 20);
    }
}

#[test]
fn merge_exits_20_when_the_enqueue_has_a_graphql_error() {
    let errors = json!({"errors": [{"message": "Head sha does not match"}]}).to_string();
    let gh = Scene {
        queue: true,
        ..Scene::ready()
    }
    .gh()
    .ok("graphql", &errors);
    let done = run(&gh).expect("refused");
    assert_eq!(
        done.lines,
        ["GitHub refused the merge: Head sha does not match"]
    );
    assert_eq!(done.code, 20);
    assert_eq!(writes(&gh).len(), 1);
}

#[test]
fn enqueue_missing_required_check_reports_a_passing_local_snapshot() {
    let error = r#"{"errors":[{"message":"Required status check \"Required\" is expected."}]}"#;
    let rules = r#"[[{"type":"required_status_checks","parameters":{"required_status_checks":[{"context":"Required"}]}}]]"#;
    let gh = Scene {
        queue: true,
        ..Scene::ready()
    }
    .gh_with_rules(rules)
    .ok("graphql", error);
    let done = run(&gh).expect("provider refusal");
    assert_eq!(done.code, 20);
    assert_eq!(done.report.outcome, super::super::Outcome::Refused);
    let line = &done.lines[0];
    assert!(
        line.starts_with(
            "GitHub refused the merge: Required status check \"Required\" is expected."
        )
    );
    assert!(line.contains(&format!("head {HEAD}")), "{line}");
    assert!(
        line.contains("local snapshot")
            && line.contains("required check \"Required\"")
            && line.contains("completed with success"),
        "{line}"
    );
    assert!(
        line.contains("GitHub says it expects this required check"),
        "{line}"
    );
    assert!(line.contains("Refresh the check state on GitHub"), "{line}");
    assert!(line.contains("rerun taskrock pr status"), "{line}");
    assert_eq!(writes(&gh).len(), 1);
}

#[test]
fn enqueue_missing_required_check_keeps_the_normal_refusal_unchanged() {
    let error = r#"{"errors":[{"message":"Required status check \"Required\" is expected."}]}"#;
    let gh = Scene {
        queue: true,
        ..Scene::ready()
    }
    .gh()
    .ok("graphql", error);
    let done = run(&gh).expect("provider refusal");
    assert_eq!(
        done.lines,
        ["GitHub refused the merge: Required status check \"Required\" is expected."]
    );
}

#[test]
fn enqueue_only_adds_context_for_the_exact_locally_passing_required_check() {
    let refusals = [
        "prefix Required status check \"Required\" is expected.",
        "Required status check \"Required\" is expected. extra",
        "Required status check \"Required\" is expected. Required status check \"Required\" is expected.",
        "Required status check \"Other\" is expected.",
        "Required status check \"Bad\\\"Name\" is expected.",
        "Required status check \"Bad\\\\Name\" is expected.",
    ];
    for refusal in refusals {
        let error = json!({"errors": [{"message": refusal}]}).to_string();
        let gh = Scene {
            queue: true,
            ..Scene::ready()
        }
        .gh_with_rules(r#"[[{"type":"required_status_checks","parameters":{"required_status_checks":[{"context":"Required"}]}}]]"#)
        .ok("graphql", &error);
        let done = run(&gh).expect("provider refusal");
        assert_eq!(done.lines, [format!("GitHub refused the merge: {refusal}")]);
        assert_eq!(
            done.refusal,
            Some(format!("GitHub refused the merge: {refusal}"))
        );
    }
}

#[test]
fn enqueue_refusal_with_trailing_newline_adds_context_and_keeps_the_line() {
    let refusal = "Required status check \"Required\" is expected.\n";
    let error = json!({"errors": [{"message": refusal}]}).to_string();
    let gh = Scene {
        queue: true,
        ..Scene::ready()
    }
    .gh_with_rules(r#"[[{"type":"required_status_checks","parameters":{"required_status_checks":[{"context":"Required"}]}}]]"#)
    .ok("graphql", &error);
    let done = run(&gh).expect("provider refusal");
    assert_eq!(done.code, 20);
    assert!(done.lines[0].starts_with(&format!("GitHub refused the merge: {refusal}")));
    assert!(
        done.lines[0].contains("local snapshot"),
        "{}",
        done.lines[0]
    );
}

#[test]
fn merge_does_not_enqueue_when_a_required_check_is_absent() {
    let gh = Scene {
        queue: true,
        check_failed: None,
        ..Scene::ready()
    }
    .gh();
    let done = run(&gh).expect("wait for check");
    assert_eq!(done.report.outcome, super::super::Outcome::NotReady);
    assert_eq!(done.code, 10);
    nothing(&gh);
}

fn queued() -> crate::gh::FakeGh {
    Scene {
        queue: true,
        ..Scene::ready()
    }
    .gh()
}

#[test]
fn merge_exits_20_when_gh_fails_on_a_graphql_errors_answer() {
    let errors = json!({"errors": [{"message": "Head sha does not match"}]}).to_string();
    let gh = queued().fail_with_output("graphql", "gh: Head sha does not match", &errors);
    let done = run(&gh).expect("refused");
    assert_eq!(
        done.lines,
        ["GitHub refused the merge: Head sha does not match"]
    );
    assert_eq!(done.code, 20);
}

#[test]
fn merge_does_not_call_a_failure_of_the_enqueue_a_refusal() {
    let failures = [
        "gh: HTTP 502: Bad Gateway (https://api.github.com/graphql)",
        "Post \"https://api.github.com/graphql\": dial tcp: lookup api.github.com: no such host",
        "gh: Bad credentials (HTTP 401)",
    ];
    for stderr in failures {
        let gh = queued().fail("graphql", stderr);
        match run(&gh) {
            Err(Error::Gh { stderr: seen, .. }) => assert_eq!(seen, stderr),
            other => panic!("{stderr:?} is an error, got {:?}", other.map(|d| d.code)),
        }
    }
}

#[test]
fn merge_exits_20_when_the_enqueue_returns_no_queue_entry() {
    let gh = queued().ok(
        "graphql",
        r#"{"data":{"enqueuePullRequest":{"mergeQueueEntry":null}}}"#,
    );
    let done = run(&gh).expect("refused");
    assert_eq!(
        done.lines,
        ["GitHub refused the merge: GitHub returned no merge queue entry"]
    );
    assert_eq!(done.code, 20);
}

#[test]
fn merge_does_not_call_a_server_error_a_refusal() {
    let gh = Scene::ready()
        .gh()
        .fail("pulls/5/merge", "gh: Server Error (HTTP 500)");
    assert!(matches!(run(&gh), Err(Error::Gh { .. })));
}

#[test]
fn merge_waits_while_no_check_has_started_and_writes_nothing() {
    let gh = Scene {
        check_failed: None,
        ..Scene::ready()
    }
    .gh();
    let done = run(&gh).expect("not ready");
    assert_eq!(done.code, 10);
    assert_eq!(done.report.outcome, super::super::Outcome::NotReady);
    assert!(done.lines[0].contains("checks_pending"), "{:?}", done.lines);
    nothing(&gh);
}

#[test]
fn merge_of_a_draft_with_a_failed_check_writes_nothing() {
    let gh = Scene {
        draft: true,
        check_failed: Some(true),
        ..Scene::ready()
    }
    .gh();
    let done = run(&gh).expect("draft is not ready");
    assert_eq!(done.code, 20);
    assert_eq!(done.report.outcome, super::super::Outcome::NotReady);
    assert!(done.lines[0].contains("draft"), "{:?}", done.lines);
    assert!(done.lines[0].contains("mark the pull request ready for review"));
    nothing(&gh);
}
