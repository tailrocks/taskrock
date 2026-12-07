//! The read right before the merge: what appeared after the gate stops the merge.

use super::{HEAD, OLD, Scene, run, writes};
use crate::pr::merge::Outcome;

fn stopped(gh: &crate::gh::FakeGh, code: u8, text: &str) {
    let done = run(gh).expect("not ready");
    assert_eq!(done.report.outcome, Outcome::NotReady);
    assert_eq!(done.code, code, "{:?}", done.lines);
    assert!(done.lines[0].contains(text), "{:?}", done.lines);
    assert_eq!(writes(gh), Vec::<String>::new());
}

#[test]
fn fence_a_thread_that_appears_after_the_gate_stops_the_merge() {
    let later = Scene {
        threads: 1,
        ..Scene::ready()
    };
    stopped(&Scene::ready().then(&later), 20, "threads_blocking");
}

#[test]
fn fence_a_bot_finding_that_appears_after_the_gate_stops_the_merge() {
    let later = Scene {
        codex_head: Some(HEAD),
        codex_findings: Some(true),
        ..Scene::ready()
    };
    stopped(&Scene::ready().then(&later), 20, "bot_review_findings");
}

#[test]
fn fence_a_bot_review_that_goes_stale_after_the_gate_stops_the_merge() {
    let gate = Scene {
        codex_head: Some(HEAD),
        config: Some(super::required()),
        ..Scene::ready()
    };
    let later = Scene {
        codex_head: Some(OLD),
        ..gate.clone()
    };
    stopped(&gate.then(&later), 20, "bot_review_missing");
}

#[test]
fn fence_a_push_after_the_gate_stops_the_merge_even_when_the_new_head_passes() {
    let later = Scene {
        head: OLD,
        ..Scene::ready()
    };
    stopped(
        &Scene::ready().then(&later),
        10,
        "the head moved from 0123456 to fedcba9",
    );
}

#[test]
fn fence_a_quiet_pull_request_still_merges_at_the_judged_head() {
    let gh = Scene::ready()
        .gh()
        .ok("pulls?base=", "[[]]")
        .ok("pulls/5/merge", r#"{"sha":"abc1234"}"#);
    let done = run(&gh).expect("merged");
    assert_eq!(done.report.outcome, Outcome::Merged);
    assert_eq!(writes(&gh).len(), 1);
}

fn reviewed() -> Scene {
    Scene {
        codex_head: Some(HEAD),
        ..Scene::ready()
    }
}

#[test]
fn fence_a_review_state_that_a_user_rewrites_after_the_gate_stops_the_merge() {
    let later = Scene {
        codex_editor: Some("the-shared-agent"),
        ..reviewed()
    };
    stopped(&reviewed().then(&later), 20, "bot_review_tampered");
}

#[test]
fn fence_a_changed_but_complete_review_state_stops_the_merge() {
    let later = Scene {
        codex_any_findings: Some(true),
        ..reviewed()
    };
    stopped(
        &reviewed().then(&later),
        20,
        "review facts of chatgpt-codex-connector",
    );
}

#[test]
fn fence_identical_review_facts_allow_the_merge() {
    let scene = Scene {
        config: Some(super::required()),
        ..reviewed()
    };
    let gh = scene
        .gh()
        .ok("pulls?base=", "[[]]")
        .ok("pulls/5/merge", r#"{"sha":"abc1234"}"#);
    assert_eq!(run(&gh).expect("merged").report.outcome, Outcome::Merged);
}

#[test]
fn fence_a_receipt_for_another_head_does_not_replace_the_gated_receipt() {
    let gate = Scene {
        config: Some(super::required()),
        ..reviewed()
    };
    let later = Scene {
        receipt_id: "R2",
        codex_head: Some(OLD),
        ..gate.clone()
    };
    stopped(&gate.then(&later), 20, "bot_review_missing");
}

#[test]
fn fence_a_review_state_that_is_deleted_after_the_gate_stops_the_merge() {
    let later = Scene {
        codex_head: None,
        ..reviewed()
    };
    stopped(&reviewed().then(&later), 20, "is gone");
}

#[test]
fn fence_a_deletion_event_after_the_gate_stops_the_merge() {
    let later = Scene {
        codex_head: None,
        codex_deleted_by: Some("editor"),
        ..reviewed()
    };
    stopped(&reviewed().then(&later), 20, "bot_review_tampered");
}

#[test]
fn gate_a_review_state_that_a_user_edited_to_completed_keeps_the_merge_closed() {
    // The comment is still authored by the connector, and its text says completed, no findings.
    for config in [None, Some(super::required()), Some(super::advisory())] {
        let scene = Scene {
            codex_editor: Some("the-shared-agent"),
            config,
            ..reviewed()
        };
        stopped(&scene.gh(), 20, "bot_review_tampered");
    }
}

#[test]
fn gate_the_same_state_written_by_the_connector_itself_lets_the_merge_go_on() {
    let scene = Scene {
        config: Some(super::required()),
        ..reviewed()
    };
    let gh = scene
        .gh()
        .ok("pulls?base=", "[[]]")
        .ok("pulls/5/merge", r#"{"sha":"abc1234"}"#);
    assert_eq!(run(&gh).expect("merged").report.outcome, Outcome::Merged);
}
