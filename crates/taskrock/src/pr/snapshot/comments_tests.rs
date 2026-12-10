//! The review state and request markers of the ledger's issue comments.

use serde_json::{Value, json};

use super::case_tests::{Case, ledger_comment, ledger_page};
use super::{BotStatus, PullSnapshot, ReviewChangeKind, Timestamp, read, request_marker};

const CODEX: &str = "chatgpt-codex-connector[bot]";

fn read_with(comments: &[Value]) -> PullSnapshot {
    let mut case = Case::recorded(2963);
    let mut other = case.reviewers[0].clone();
    "x[bot]".clone_into(&mut other.login);
    case.reviewers.push(other);
    case.ledger = Some(vec![Ok(ledger_page(comments, &[], &[]).to_string())]);
    read(&case.gh(), &case.link(), &case.reviewers).expect("the pull is read")
}

fn comment(login: &str, body: &str) -> Value {
    ledger_comment(&json!({"body": body, "created_at": "2026-11-26T19:50:26Z",
        "updated_at": "2026-11-27T20:35:55Z", "user": {"login": login}}))
}

fn state(code_status: &str, findings: Option<bool>) -> String {
    let code = json!({"commit_sha": "a".repeat(40), "status": code_status,
        "has_unresolved_findings": findings, "has_any_findings": true});
    let security = json!({"commit_sha": "b".repeat(40), "status": "completed"});
    summary(&json!({"code_review": code, "security_review": security}))
}

fn summary(state: &Value) -> String {
    format!("<!-- codex-pull-request-review-summary -->\n<!-- codex-review-state:v1 {state} -->")
}

#[test]
fn comments_keep_the_author_and_the_last_update_of_a_bot_state() {
    let found = read_with(&[comment(CODEX, &state("completed", None))]);
    let seen = &found.bot_states[0];
    assert_eq!(seen.login, CODEX);
    let edited = Timestamp::parse("2026-11-27T20:35:55Z").expect("a time");
    assert_eq!(seen.seen_at, edited);
    assert_eq!(
        (seen.code.sha.as_str(), seen.security.sha.as_str()),
        (&*"a".repeat(40), &*"b".repeat(40))
    );
}

#[test]
fn comments_distinguish_any_findings_from_unresolved_findings() {
    let all = [Some(true), Some(false), None]
        .map(|findings| comment("x[bot]", &state("completed", findings)));
    let found = read_with(&all);
    let flags: Vec<_> = found
        .bot_states
        .iter()
        .map(|s| (s.code.findings, s.code.has_any_findings))
        .collect();
    assert_eq!(
        flags,
        [
            (Some(true), Some(true)),
            (Some(false), Some(true)),
            (None, Some(true))
        ]
    );
}

#[test]
fn comments_read_failed_and_unknown_statuses_as_terminal() {
    for status in ["failed", "queued"] {
        let found = read_with(&[comment("x[bot]", &state(status, None))]);
        assert_eq!(found.bot_states[0].code.status, BotStatus::Failed);
        assert_eq!(found.bot_states[0].security.status, BotStatus::Completed);
    }
}

#[test]
fn comments_read_null_security_review_as_incomplete() {
    let code = json!({"commit_sha":"a".repeat(40), "status":"completed", "has_any_findings":true, "has_unresolved_findings":true});
    let security = json!({"commit_sha":null,"status":null,"has_any_findings":null,"has_unresolved_findings":null});
    let body = summary(&json!({"code_review":code,"security_review":security}));
    let found = read_with(&[comment(CODEX, &body)]);
    assert_eq!(found.bot_states.len(), 1);
    assert_eq!(found.bot_states[0].security.status, BotStatus::Running);
    assert_eq!(found.bot_states[0].security.sha, "");
    assert_eq!(found.problems, [] as [String; 0]);
}

#[test]
fn comments_read_a_request_of_a_head_and_a_login() {
    let head = "c".repeat(40);
    let body = format!("@codex review\n\n{}", request_marker(&head, "x[bot]"));
    let found = read_with(&[comment("reviewer", &body)]);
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
fn comments_ignore_user_state_and_report_a_malformed_bot_state() {
    let bad = &summary(&json!({"nope": 1}));
    let user = read_with(&[
        comment("chatgpt-codex-connector", &state("completed", None)),
        comment("someone", bad),
    ]);
    assert!(user.bot_states.is_empty() && user.unreadable_states.is_empty());
    assert_eq!(user.review_ledger.bot_activity, [] as [String; 0]);
    let bot = read_with(&[comment("x[bot]", bad)]);
    assert_eq!(bot.bot_states, []);
    assert_eq!(bot.unreadable_states[0].login, "x[bot]");
    assert_eq!(bot.review_ledger.bot_activity, ["x[bot]"]);
}

#[test]
fn comments_take_a_state_only_from_the_summary_comment_of_a_configured_reviewer() {
    let real = state("completed", None);
    let quoted = format!("The diff adds:\n{real}");
    let unmarked = real.replace("<!-- codex-pull-request-review-summary -->\n", "");
    let found = read_with(&[
        comment("other[bot]", &real),
        comment("other[bot]", &summary(&json!({"nope": 1}))),
        comment(CODEX, &quoted),
        comment(CODEX, &unmarked),
    ]);
    assert_eq!(found.bot_states, []);
    assert_eq!(found.unreadable_states, []);
    assert_eq!(found.problems, [] as [String; 0]);
}

#[test]
fn comments_date_an_edited_request_by_its_last_edit() {
    let body = request_marker(&"c".repeat(40), "x[bot]");
    let mut node = comment("reviewer", &body);
    node["lastEditedAt"] = json!("2026-11-28T09:00:00Z");
    let found = read_with(&[node]);
    assert_eq!(
        found.requests[0].at,
        Timestamp::parse("2026-11-28T09:00:00Z").expect("a time")
    );
}

fn edited_state(editor: Value) -> PullSnapshot {
    let mut node = comment(CODEX, &state("completed", Some(false)));
    node["lastEditedAt"] = json!("2026-11-28T09:00:00Z");
    node["editor"] = editor;
    read_with(&[node])
}

#[test]
fn comments_another_editor_cannot_attest_the_state() {
    for editor in [
        json!({"login": "chatgpt-codex-connector", "__typename": "User"}),
        json!({"login": "other-app", "__typename": "Bot"}),
        Value::Null,
    ] {
        let found = edited_state(editor);
        assert_eq!(found.bot_states, []);
        let change = &found.review_ledger.changes[0];
        assert_eq!(change.kind, ReviewChangeKind::CommentEdited);
        assert_eq!(change.login, CODEX);
    }
}

#[test]
fn comments_the_bot_can_edit_its_own_state() {
    for login in ["chatgpt-codex-connector", CODEX] {
        let found = edited_state(json!({"login": login, "__typename": "Bot"}));
        assert_eq!(found.bot_states.len(), 1, "{login}");
        assert_eq!(found.review_ledger.changes, []);
    }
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
        read(&case.gh(), &case.link(), &case.reviewers)
            .expect("the pull is read")
            .thread_resolution
    };
    assert_eq!(rules(Ok(thread(true))), Some(true));
    assert_eq!(rules(Ok(thread(false))), Some(false));
    assert_eq!(rules(Ok("[[]]".to_owned())), Some(false));
    assert_eq!(rules(Err("gh: Forbidden (HTTP 403)".to_owned())), None);
}
