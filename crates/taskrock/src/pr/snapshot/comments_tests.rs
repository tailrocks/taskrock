//! The review states and the requests that the snapshot reads from the issue comments, and the
//! rule of the base branch about review threads.

use serde_json::{Value, json};

use super::case_tests::Case;
use super::{BotStatus, PullSnapshot, Timestamp, read, request_marker};

fn read_with(comments: &[Value]) -> PullSnapshot {
    let mut case = Case::recorded(2963);
    case.comments = json!([comments]).to_string();
    read(&case.gh(), &case.link()).expect("the pull is read")
}

fn comment(login: &str, body: &str) -> Value {
    json!({"body": body, "created_at": "2026-11-26T19:50:26Z", "updated_at": "2026-11-27T20:35:55Z",
        "user": {"login": login}})
}

fn state(code_status: &str, findings: Option<bool>) -> String {
    let code = json!({"commit_sha": "a".repeat(40), "status": code_status,
        "has_unresolved_findings": findings});
    let security = json!({"commit_sha": "b".repeat(40), "status": "completed"});
    format!(
        "<!-- codex-review-state:v1 {} -->",
        json!({"code_review": code, "security_review": security})
    )
}

#[test]
fn comments_keep_the_author_and_the_last_edit_of_each_state() {
    let found = read_with(&[comment("the-shared-agent", &state("completed", None))]);
    let seen = &found.bot_states[0];
    assert_eq!(seen.login, "the-shared-agent");
    let edited = Timestamp::parse("2026-11-27T20:35:55Z").expect("a time");
    assert_eq!(seen.seen_at, edited);
    assert_eq!(
        (seen.code.sha.as_str(), seen.security.sha.as_str()),
        (&*"a".repeat(40), &*"b".repeat(40))
    );
}

#[test]
fn comments_read_the_findings_flag_as_true_false_or_unknown() {
    let all = [Some(true), Some(false), None]
        .map(|findings| comment("x[bot]", &state("completed", findings)));
    let found = read_with(&all);
    let flags: Vec<_> = found.bot_states.iter().map(|s| s.code.findings).collect();
    assert_eq!(flags, [Some(true), Some(false), None]);
}

#[test]
fn comments_read_a_status_that_is_not_completed_as_running() {
    let found = read_with(&[comment("x[bot]", &state("failed", None))]);
    assert_eq!(found.bot_states[0].code.status, BotStatus::Running);
    assert_eq!(found.bot_states[0].security.status, BotStatus::Completed);
}

#[test]
fn comments_read_a_request_of_a_head_and_a_login() {
    let head = "c".repeat(40);
    let body = format!("@codex review\n\n{}", request_marker(&head, "x[bot]"));
    let found = read_with(&[comment("the-shared-agent", &body)]);
    let request = &found.requests[0];
    assert_eq!(
        (request.head.as_str(), request.login.as_str()),
        (head.as_str(), "x[bot]")
    );
    assert_eq!(
        request.at,
        Timestamp::parse("2026-11-26T19:50:26Z").expect("a time")
    );
}

#[test]
fn comments_with_a_state_that_does_not_parse_are_a_problem_only_for_an_app() {
    let bad = "<!-- codex-review-state:v1 {\"nope\":1} -->";
    let found = read_with(&[comment("someone", bad)]);
    assert!(
        found.bot_states.is_empty() && found.problems.is_empty(),
        "{:?}",
        found.problems
    );
    let found = read_with(&[comment("x[bot]", bad)]);
    assert!(found.bot_states.is_empty() && found.problems[0].contains("x[bot]"));
}

#[test]
fn rules_say_whether_the_base_waits_for_review_threads() {
    let thread = |on: bool| {
        json!([[{"type": "pull_request", "parameters": {"required_review_thread_resolution": on}}]])
            .to_string()
    };
    let rules = |rules: Result<String, String>| {
        let mut case = Case::recorded(2963);
        case.rules = rules;
        read(&case.gh(), &case.link())
            .expect("the pull is read")
            .thread_resolution
    };
    assert_eq!(rules(Ok(thread(true))), Some(true));
    assert_eq!(rules(Ok(thread(false))), Some(false));
    assert_eq!(rules(Ok("[[]]".to_owned())), Some(false));
    assert_eq!(rules(Err("gh: Forbidden (HTTP 403)".to_owned())), None);
}
