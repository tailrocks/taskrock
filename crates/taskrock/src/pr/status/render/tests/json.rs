//! Tests of the JSON of a verdict.

use serde_json::Value;

use super::recorded;
use crate::pr::status::render::json;

fn sorted_keys(value: &Value) -> Vec<&str> {
    let mut keys: Vec<&str> = value
        .as_object()
        .expect("an object")
        .keys()
        .map(String::as_str)
        .collect();
    keys.sort_unstable();
    keys
}

#[test]
fn status_render_json_has_the_documented_keys() {
    let (link, snapshot, verdict) = recorded(3033);
    let raw = json(&link, &snapshot, &verdict);
    assert!(raw.contains("\n  \"schema\": 1,"), "pretty-printed");
    let value: Value = serde_json::from_str(&raw).expect("JSON");
    assert_eq!(
        sorted_keys(&value),
        [
            "findings", "head", "next", "number", "repo", "schema", "state", "threads"
        ]
    );
    assert_eq!(value["repo"], "tailrocks/velnor-new");
    assert_eq!(value["number"], 3033);
    assert_eq!(value["state"], "BLOCKED");
    assert_eq!(value["head"], verdict.head.as_str());
    let finding = &value["findings"][1];
    assert_eq!(
        sorted_keys(finding),
        ["code", "detail", "items", "kind", "next", "owner"]
    );
    assert_eq!(finding["code"], "threads_blocking");
    assert_eq!(finding["kind"], "blocker");
    assert_eq!(finding["items"].as_array().expect("items").len(), 12);
}

#[test]
fn status_render_json_lists_the_unresolved_threads() {
    let (link, mut snapshot, verdict) = recorded(3033);
    snapshot.threads[0].resolved = true;
    let resolved = snapshot.threads[0].id.clone();
    assert!(
        snapshot.threads.iter().any(|t| t.resolved),
        "a resolved thread"
    );
    let value: Value = serde_json::from_str(&json(&link, &snapshot, &verdict)).expect("JSON");
    let threads = value["threads"].as_array().expect("threads");
    assert_eq!(threads.len(), snapshot.threads.len() - 1);
    assert!(threads.iter().all(|t| t["id"] != resolved.as_str()));
    assert_eq!(
        sorted_keys(&threads[0]),
        ["author", "class", "id", "severity", "url"]
    );
    assert_eq!(threads[0]["class"], "blocking");
}

#[test]
fn status_render_json_reads_the_severity_badge() {
    let (link, snapshot, verdict) = recorded(3033);
    let value: Value = serde_json::from_str(&json(&link, &snapshot, &verdict)).expect("JSON");
    assert_eq!(value["threads"][0]["severity"], "P1");
}

#[test]
fn status_render_json_severity_is_null_when_unreadable() {
    let (link, mut snapshot, verdict) = recorded(3033);
    let open = snapshot
        .threads
        .iter()
        .position(|t| !t.resolved)
        .expect("an open thread");
    snapshot.threads[open].first_body = "no badge here".into();
    let value: Value = serde_json::from_str(&json(&link, &snapshot, &verdict)).expect("JSON");
    let first = value["threads"].as_array().expect("threads")[0].clone();
    assert_eq!(first["severity"], Value::Null);
}

#[test]
fn status_render_a_note_is_a_finding_of_kind_note_on_a_ready_pull_request() {
    let (link, mut snapshot, _) = recorded(2932);
    snapshot.state = crate::pr::snapshot::PullState::Open;
    snapshot.thread_resolution = Some(false);
    let verdict =
        crate::pr::status::evaluate::evaluate(&snapshot, &crate::config::default(), &link);
    let value: Value = serde_json::from_str(&json(&link, &snapshot, &verdict)).expect("JSON");
    let notes: Vec<&Value> = value["findings"]
        .as_array()
        .expect("findings")
        .iter()
        .filter(|finding| finding["kind"] == "note")
        .collect();
    assert_eq!(notes.len(), 1, "{value}");
    assert_eq!(notes[0]["code"], "thread_resolution_off");
    let text = crate::pr::status::render::text(&link, &snapshot, &verdict);
    assert!(
        text.contains("[note] thread_resolution_off (owner)"),
        "{text}"
    );
}
