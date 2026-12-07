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
