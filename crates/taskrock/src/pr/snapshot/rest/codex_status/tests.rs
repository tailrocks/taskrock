use crate::pr::snapshot::case_tests::Case;
use crate::pr::snapshot::read;

fn snapshot(case: &Case) -> crate::pr::snapshot::PullSnapshot {
    read(&case.gh(), &case.link()).expect("the pull is read")
}

#[test]
fn snapshot_a_null_codex_review_status_is_pending() {
    let mut case = Case::recorded(2932);
    case.comments = case
        .comments
        .replacen(r#"\"status\":\"completed\""#, r#"\"status\":null"#, 1);
    let snapshot = snapshot(&case);
    let codex = snapshot.codex.expect("the Codex state parses");
    assert!(codex.code_status == "pending" && codex.security_status == "completed");
    assert!(snapshot.problems.is_empty(), "{:?}", snapshot.problems);
}

#[test]
fn snapshot_a_missing_codex_review_status_is_a_problem() {
    let mut case = Case::recorded(2932);
    case.comments = case
        .comments
        .replacen(r#",\"status\":\"completed\""#, "", 1);
    let snapshot = snapshot(&case);
    assert!(
        snapshot.codex.is_none()
            && snapshot
                .problems
                .iter()
                .any(|problem| problem.contains("Codex")),
        "codex: {:?}, problems: {:?}",
        snapshot.codex,
        snapshot.problems
    );
}

#[test]
fn snapshot_null_security_review_fields_are_pending() {
    let mut case = Case::recorded(2932);
    case.comments =
        include_str!("../../../../../fixtures/pr/comments-codex-security-unrun.json").to_owned();
    let snapshot = snapshot(&case);
    let codex = snapshot
        .codex
        .unwrap_or_else(|| panic!("Codex state failed to parse: {:?}", snapshot.problems));
    assert_eq!(codex.code_status, "completed");
    assert_eq!(codex.security_status, "pending");
    assert!(snapshot.problems.is_empty(), "{:?}", snapshot.problems);
}

#[test]
fn snapshot_a_missing_codex_commit_sha_is_a_problem() {
    let mut case = Case::recorded(2932);
    case.comments = case.comments.replace(
        r#"\"commit_sha\":\"75c6f1aca47e653f7c77fee6c016bde2ff679a32\","#,
        "",
    );
    let snapshot = snapshot(&case);
    assert!(
        snapshot.codex.is_none()
            && snapshot
                .problems
                .iter()
                .any(|problem| problem.contains("Codex")),
        "codex: {:?}, problems: {:?}",
        snapshot.codex,
        snapshot.problems
    );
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
    let codex = snapshot.codex.expect("the Codex state parses");
    assert_eq!(codex.code_status, "pending");
    assert_eq!(codex.security_status, "completed");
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
        let snapshot = snapshot(&case);
        assert!(
            snapshot.codex.is_none()
                && snapshot
                    .problems
                    .iter()
                    .any(|problem| problem.contains("Codex")),
            "value {value}: codex: {:?}, problems: {:?}",
            snapshot.codex,
            snapshot.problems
        );
    }
}
