//! `pr request-review` answers as `pr status` judges: for a head that is still in time or stuck,
//! a failed review, and a state that cannot be read.

use serde_json::{Value, json};

use super::super::support_tests::{CODEX, HEAD, LONG_AGO, Scene, asked, posts, run};

/// A scene of a repository where one review is required.
fn required(comments: Vec<Value>) -> Scene {
    let good = include_str!("../../../../fixtures/config-good.toml");
    let mut scene = Scene::at(HEAD, comments);
    scene.config = Some(good.replace("repos               = [\"velnor-new\"]", "repos = []"));
    scene
}

fn said(scene: &Scene, again: bool) -> (String, u8, usize) {
    let (gh, result) = run(scene, again);
    let outcome = result.expect("answered");
    (outcome.lines.join("\n"), outcome.code, posts(&gh).len())
}

#[test]
fn request_review_leaves_a_young_head_to_the_reviewer() {
    let mut scene = required(vec![]);
    scene.suite = Some("2026-12-02T11:59:00Z");
    let (line, code, posted) = said(&scene, true);
    assert!(line.contains("has not started on 0123456"), "{line}");
    assert_eq!((code, posted), (0, 0));
}

#[test]
fn request_review_an_old_head_is_stuck_as_the_status_says() {
    let mut scene = required(vec![]);
    scene.suite = Some(LONG_AGO);
    let (line, code, posted) = said(&scene, false);
    assert!(line.contains("is stuck on 0123456"), "{line}");
    assert_eq!((code, posted), (20, 0));
    assert_eq!(said(&scene, true).2, 1);
}

#[test]
fn request_review_a_head_that_was_just_marked_ready_is_not_stuck() {
    let mut scene = required(vec![]);
    scene.suite = Some(LONG_AGO);
    scene.ready = Some("2026-12-02T11:59:00Z");
    let (line, code, posted) = said(&scene, false);
    assert!(line.contains("has not started"), "{line}");
    assert_eq!((code, posted), (0, 0));
}

fn failed() -> Value {
    let part = json!({"commit_sha": HEAD, "status": "failed"});
    let state = json!({"code_review": part, "security_review": part});
    json!({"body": format!("<!-- codex-pull-request-review-summary -->\n<!-- codex-review-state:v1 {state} -->"),
        "created_at": LONG_AGO, "updated_at": "2026-12-02T11:50:00Z", "user": {"login": CODEX}})
}

#[test]
fn request_review_says_that_a_review_failed_and_asks_only_with_again() {
    let mut scene = Scene::at(HEAD, vec![failed()]);
    let (line, code, posted) = said(&scene, false);
    assert!(line.contains("its review of 0123456 failed"), "{line}");
    assert_eq!((code, posted), (20, 0));
    assert_eq!(said(&scene, true).2, 1);
    scene
        .comments
        .push(asked(HEAD, CODEX, "2026-12-02T11:59:00Z"));
    let (line, code, posted) = said(&scene, true);
    assert!(line.contains("was asked again already"), "{line}");
    assert_eq!((code, posted), (0, 0));
}

#[test]
fn request_review_posts_nothing_for_a_second_state_comment() {
    let scene = Scene::at(HEAD, vec![failed(), failed()]);
    let (line, code, posted) = said(&scene, true);
    assert!(line.contains("2 review state comments"), "{line}");
    assert_eq!((code, posted), (20, 0));
}
