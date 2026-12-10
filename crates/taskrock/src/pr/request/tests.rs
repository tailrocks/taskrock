//! Tests of `pr request-review` against a scripted `gh`: a request is posted once for a head
//! and a reviewer, and only `--again` asks a stuck review once more.

use serde_json::json;

use super::request_marker;

mod answers;
mod stuck;

use super::support_tests::{CODEX, FAR_AHEAD, HEAD, OLD, Scene, asked, posts, run};

#[test]
fn request_review_asks_once_for_a_head_and_a_reviewer() {
    let (gh, result) = run(&Scene::at(HEAD, vec![]), false);
    assert_eq!(result.expect("asked").code, 0);
    let bodies = posts(&gh);
    assert_eq!(bodies.len(), 1, "{bodies:?}");
    assert!(bodies[0].starts_with("@codex review\n\n"));
    assert!(bodies[0].contains(&request_marker(HEAD, CODEX)));
    // The second run reads the comment that the first run posted: nothing is posted again.
    let comment =
        json!({"body": bodies[0], "created_at": FAR_AHEAD, "user": {"login": "the-shared-agent"}});
    let (gh, result) = run(&Scene::at(HEAD, vec![comment]), false);
    let outcome = result.expect("already asked");
    assert_eq!(outcome.code, 0);
    assert!(
        outcome.lines[0].contains("was asked for 0123456 already"),
        "{:?}",
        outcome.lines
    );
    assert_eq!(posts(&gh), Vec::<String>::new());
}

#[test]
fn request_review_asks_again_for_a_new_head() {
    let before = asked(OLD, CODEX, FAR_AHEAD);
    let (gh, result) = run(&Scene::at(HEAD, vec![before]), false);
    result.expect("asked");
    assert_eq!(posts(&gh).len(), 1);
}

#[test]
fn request_review_a_request_for_another_reviewer_does_not_count() {
    let other = asked(HEAD, "other[bot]", FAR_AHEAD);
    let (gh, result) = run(&Scene::at(HEAD, vec![other]), false);
    result.expect("asked");
    assert_eq!(posts(&gh).len(), 1);
}
