//! What the Codex connector really wrote on pull requests of tailrocks/taskrock, from
//! `fixtures/pr/codex-states.json`.

use serde_json::{Value, json};

use super::independent::{judged, needing};
use super::{codes, ready, verdict};
use crate::pr::snapshot::case_tests::{Case, ledger_page};
use crate::pr::snapshot::{PullSnapshot, Timestamp, read};

const FIXTURE: &str = include_str!("../../../../../fixtures/pr/codex-states.json");

/// The state comment and the threads of the recorded pull request `pr` after `edit`, read one
/// minute after the comment was last written, on a pull request with nothing else to find.
fn recorded(pr: u64, edit: impl FnOnce(&mut Value)) -> PullSnapshot {
    let fixture: Value = serde_json::from_str(FIXTURE).expect("the fixture is JSON");
    let cases = fixture["cases"].as_array().expect("cases");
    let mut case = cases
        .iter()
        .find(|c| c["pr"] == pr)
        .expect("a case")
        .clone();
    edit(&mut case);
    let threads = case["threads"].as_array().expect("threads").iter();
    let nodes: Vec<Value> = threads
        .map(|thread| {
            let commit = thread["originalCommit"].as_str();
            json!({"id": "T", "isResolved": thread["isResolved"], "comments": {"totalCount": 1,
                "nodes": [{"databaseId": 1, "url": "u", "body": "![P1 Badge](x)",
                    "author": thread["author"],
                    "originalCommit": commit.map(|oid| json!({"oid": oid}))}]}})
        })
        .collect();
    let graph = json!({"data": {"repository": {"mergeQueue": null, "pullRequest": {
        "mergeQueueEntry": null, "reviewThreads": {
            "pageInfo": {"hasNextPage": false, "endCursor": null}, "nodes": nodes}}}}});
    let mut source = Case::recorded(2963);
    let ledger = ledger_page(std::slice::from_ref(&case["comment"]), &[], &[]);
    source.ledger = Some(vec![Ok(ledger.to_string())]);
    source.graphs = vec![graph.to_string()];
    let found = read(&source.gh(), &source.link(), &source.reviewers).expect("the pull is read");
    assert_eq!(found.problems, [] as [String; 0]);
    let head = case["head"].as_str().expect("a head");
    let mut snapshot = ready();
    snapshot.head_sha = head.to_owned();
    snapshot.verdicts = vec![verdict(true, head, 1)];
    snapshot.read_at = Timestamp(found.bot_states[0].seen_at.0 + 60);
    snapshot.bot_states = found.bot_states;
    snapshot.threads = found.threads;
    snapshot.review_ledger = found.review_ledger;
    snapshot
}

fn found(snapshot: &PullSnapshot) -> Vec<&'static str> {
    codes(&judged(snapshot, &needing(1)))
}

/// `edit` of the state line of the comment: `from` must be there.
fn rewrite(case: &mut Value, from: &str, to: &str) {
    let body = case["comment"]["body"].as_str().expect("a body");
    assert!(body.contains(from), "{from}");
    case["comment"]["body"] = json!(body.replacen(from, to, 1));
}

#[test]
fn connector_a_clean_head_passes_without_a_review_and_with_null_security_flags() {
    for pr in [315, 313] {
        let snapshot = recorded(pr, |_| {});
        assert_eq!(found(&snapshot), [] as [&str; 0], "#{pr}");
    }
}

#[test]
fn connector_resolved_threads_on_the_head_outweigh_the_flag_that_stays_set() {
    let snapshot = recorded(210, |_| {});
    assert_eq!(snapshot.bot_states[0].code.findings, Some(true));
    assert_eq!(found(&snapshot), [] as [&str; 0]);
}

#[test]
fn connector_unresolved_threads_on_the_head_are_findings() {
    let snapshot = recorded(314, |_| {});
    assert_eq!(
        found(&snapshot),
        ["threads_blocking", "bot_review_findings"]
    );
}

#[test]
fn connector_an_unresolved_thread_of_an_older_head_is_a_finding() {
    let unresolved = recorded(313, |case| case["threads"][0]["isResolved"] = json!(false));
    assert_eq!(
        found(&unresolved),
        ["threads_blocking", "bot_review_findings"]
    );
    let of_a_person = recorded(313, |case| {
        case["threads"][0]["isResolved"] = json!(false);
        case["threads"][0]["author"] = json!({"login": "someone", "__typename": "User"});
    });
    assert_eq!(found(&of_a_person), ["threads_human"]);
}

/// Pull request 266: `has_any_findings` true, `has_unresolved_findings` null, and no thread
/// written on the head.
#[test]
fn connector_a_flag_with_no_thread_on_the_head_is_a_finding() {
    assert_eq!(found(&recorded(266, |_| {})), ["bot_review_findings"]);
}

#[test]
fn connector_an_explicit_no_unresolved_findings_outweighs_any_findings() {
    let snapshot = recorded(315, |case| {
        rewrite(
            case,
            r#""has_any_findings":false"#,
            r#""has_any_findings":true"#,
        );
    });
    assert_eq!(found(&snapshot), [] as [&str; 0]);
}

#[test]
fn connector_a_security_review_that_has_not_ended_is_pending() {
    for pr in [316, 323] {
        assert_eq!(
            found(&recorded(pr, |_| {})),
            ["bot_review_pending"],
            "#{pr}"
        );
    }
    let no_status = recorded(315, |case| {
        rewrite(case, r#""status":"completed"}"#, r#""status":null}"#);
    });
    assert_eq!(found(&no_status), ["bot_review_pending"]);
}

#[test]
fn connector_a_failed_security_review_is_a_blocker_for_a_person() {
    assert_eq!(found(&recorded(307, |_| {})), ["bot_review_failed"]);
}
