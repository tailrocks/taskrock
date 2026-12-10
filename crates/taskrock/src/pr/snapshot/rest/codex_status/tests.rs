use crate::pr::snapshot::case_tests::Case;
use crate::pr::snapshot::{BotState, BotStatus, PullSnapshot, read};

fn snapshot(case: &Case) -> PullSnapshot {
    read(&case.gh(), &case.link()).expect("the pull is read")
}

fn codex(snapshot: &PullSnapshot) -> &BotState {
    snapshot
        .bot_states
        .last()
        .unwrap_or_else(|| panic!("Codex state failed to parse: {:?}", snapshot.problems))
}

fn assert_refused(snapshot: &PullSnapshot) {
    assert!(
        snapshot.bot_states.is_empty()
            && snapshot
                .problems
                .iter()
                .any(|problem| problem.contains("does not parse")),
        "states: {:?}, problems: {:?}",
        snapshot.bot_states,
        snapshot.problems
    );
}

#[test]
fn snapshot_a_null_codex_review_status_is_pending() {
    let mut case = Case::recorded(2932);
    case.comments = case
        .comments
        .replacen(r#"\"status\":\"completed\""#, r#"\"status\":null"#, 1);
    let snapshot = snapshot(&case);
    let codex = codex(&snapshot);
    assert_eq!(codex.code.status, BotStatus::Running);
    assert_eq!(codex.security.status, BotStatus::Completed);
    assert!(snapshot.problems.is_empty(), "{:?}", snapshot.problems);
}

#[test]
fn snapshot_a_missing_codex_review_status_is_a_problem() {
    let mut case = Case::recorded(2932);
    case.comments = case
        .comments
        .replacen(r#",\"status\":\"completed\""#, "", 1);
    assert_refused(&snapshot(&case));
}

#[test]
fn snapshot_null_security_review_fields_are_pending() {
    let mut case = Case::recorded(2932);
    case.comments =
        include_str!("../../../../../fixtures/pr/comments-codex-security-unrun.json").to_owned();
    let snapshot = snapshot(&case);
    let codex = codex(&snapshot);
    assert_eq!(codex.code.status, BotStatus::Completed);
    assert_eq!(codex.security.status, BotStatus::Running);
    assert!(snapshot.problems.is_empty(), "{:?}", snapshot.problems);
}

#[test]
fn snapshot_a_missing_codex_commit_sha_is_a_problem() {
    let mut case = Case::recorded(2932);
    case.comments = case.comments.replace(
        r#"\"commit_sha\":\"75c6f1aca47e653f7c77fee6c016bde2ff679a32\","#,
        "",
    );
    assert_refused(&snapshot(&case));
}

#[test]
fn snapshot_a_null_codex_commit_sha_is_pending() {
    let mut case = Case::recorded(2932);
    case.comments = case.comments.replacen(
        r#"\"commit_sha\":\"75c6f1aca47e653f7c77fee6c016bde2ff679a32\""#,
        r#"\"commit_sha\":null"#,
        1,
    );
    let snapshot = snapshot(&case);
    let codex = codex(&snapshot);
    assert_eq!(codex.code.status, BotStatus::Running);
    assert_eq!(codex.security.status, BotStatus::Completed);
    assert!(snapshot.problems.is_empty(), "{:?}", snapshot.problems);
}

#[test]
fn snapshot_a_codex_commit_sha_of_the_wrong_type_is_a_problem() {
    for value in ["7", "{}", "[]"] {
        let mut case = Case::recorded(2932);
        case.comments = case.comments.replace(
            r#"\"commit_sha\":\"75c6f1aca47e653f7c77fee6c016bde2ff679a32\""#,
            &format!(r#"\"commit_sha\":{value}"#),
        );
        assert_refused(&snapshot(&case));
    }
}
