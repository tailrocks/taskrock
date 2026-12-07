//! The stuck, refused and skipped paths of `pr request-review`.

use serde_json::json;

use super::super::support_tests::{CODEX, FAR_AHEAD, HEAD, LONG_AGO, Scene, asked, posts, run};
use crate::error::Error;

#[test]
fn request_review_a_stuck_review_is_asked_again_only_with_again() {
    let stuck = vec![asked(HEAD, CODEX, LONG_AGO)];
    let (gh, result) = run(&Scene::at(HEAD, stuck.clone()), false);
    let outcome = result.expect("stuck");
    assert_eq!(outcome.code, 20);
    assert!(
        outcome.lines[0].contains("is stuck on 0123456"),
        "{:?}",
        outcome.lines
    );
    assert_eq!(posts(&gh), Vec::<String>::new());
    let (gh, result) = run(&Scene::at(HEAD, stuck), true);
    assert_eq!(result.expect("asked again").code, 0);
    assert_eq!(posts(&gh).len(), 1);
}

#[test]
fn request_review_again_does_nothing_while_the_request_is_in_time() {
    let waiting = vec![asked(HEAD, CODEX, FAR_AHEAD)];
    let (gh, result) = run(&Scene::at(HEAD, waiting), true);
    assert_eq!(result.expect("waits").code, 0);
    assert_eq!(posts(&gh), Vec::<String>::new());
}

#[test]
fn request_review_again_respects_a_recent_request_after_an_old_state() {
    for status in ["running", "completed"] {
        let state = json!({"code_review": {"commit_sha": HEAD, "status": status, "has_any_findings": false, "has_unresolved_findings": false},
            "security_review": {"commit_sha": HEAD, "status": status, "has_any_findings": false, "has_unresolved_findings": false}});
        let review = json!({"body": format!("<!-- codex-review-state:v1 {state} -->"),
            "created_at": LONG_AGO, "updated_at": LONG_AGO, "user": {"login": CODEX}});
        let mut scene = Scene::at(
            HEAD,
            vec![review, asked(HEAD, CODEX, "2026-12-02T11:59:00Z")],
        );
        scene.receipt = false;
        let (gh, result) = run(&scene, true);
        assert_eq!(result.expect("waits").code, 0);
        assert_eq!(posts(&gh), Vec::<String>::new());
    }
}

#[test]
fn request_review_two_consecutive_again_calls_post_only_once() {
    for status in ["running", "completed"] {
        let state = json!({"code_review": {"commit_sha": HEAD, "status": status, "has_any_findings": false, "has_unresolved_findings": false},
            "security_review": {"commit_sha": HEAD, "status": status, "has_any_findings": false, "has_unresolved_findings": false}});
        let review = json!({"body": format!("<!-- codex-review-state:v1 {state} -->"),
            "created_at": LONG_AGO, "updated_at": LONG_AGO, "user": {"login": CODEX}});
        let mut scene = Scene::at(HEAD, vec![review]);
        scene.receipt = false;
        let (first, result) = run(&scene, true);
        assert_eq!(result.expect("asked again").code, 0);
        let bodies = posts(&first);
        assert_eq!(bodies.len(), 1);
        scene.comments.push(json!({"body": bodies[0], "created_at": "2026-12-02T11:59:00Z", "user": {"login": "the-shared-agent"}}));
        let (second, result) = run(&scene, true);
        assert_eq!(result.expect("waits").code, 0);
        assert_eq!(posts(&second), Vec::<String>::new());
    }
}

#[test]
fn request_review_does_not_ask_a_reviewer_that_reviewed_the_head() {
    let state = json!({"code_review": {"commit_sha": HEAD, "status": "completed", "has_any_findings": false, "has_unresolved_findings": false},
        "security_review": {"commit_sha": HEAD, "status": "completed", "has_any_findings": false, "has_unresolved_findings": false}});
    let review = json!({"body": format!("<!-- codex-review-state:v1 {state} -->"),
        "created_at": LONG_AGO, "updated_at": LONG_AGO, "user": {"login": CODEX}});
    let (gh, result) = run(&Scene::at(HEAD, vec![review]), false);
    assert!(result.expect("done").lines[0].contains("has reviewed 0123456"));
    assert_eq!(posts(&gh), Vec::<String>::new());
}

#[test]
fn request_review_refuses_a_draft_and_a_pull_request_it_could_not_read() {
    let mut scene = Scene::at(HEAD, vec![]);
    scene.draft = true;
    let (gh, result) = run(&scene, false);
    assert!(matches!(result, Err(Error::Refused(_))));
    assert_eq!(posts(&gh), Vec::<String>::new());
    let mut scene = Scene::at(HEAD, vec![]);
    scene.unreadable = true;
    let (gh, result) = run(&scene, false);
    assert!(matches!(result, Err(Error::Refused(_))));
    assert_eq!(posts(&gh), Vec::<String>::new());
}

#[test]
fn request_review_names_a_reviewer_that_cannot_be_asked() {
    let good = include_str!("../../../../fixtures/config-good.toml");
    let mut scene = Scene::at(HEAD, vec![]);
    scene.config = Some(
        good.replace("repos               = [\"velnor-new\"]", "repos = []")
            .replace("request = \"@codex review\"", ""),
    );
    let (gh, result) = run(&scene, false);
    assert!(result.expect("named").lines[0].contains("cannot be asked"));
    assert_eq!(posts(&gh), Vec::<String>::new());
}
