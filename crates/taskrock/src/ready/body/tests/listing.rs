use super::super::bodies;
use super::item;
use crate::gh::FakeGh;

#[test]
fn bodies_lists_open_issues_and_skips_pull_requests() {
    let answer = r#"[[{"number":1,"body":"one"},{"number":2,"body":"pr","pull_request":{}},{"number":3,"body":null}]]"#;
    let gh = FakeGh::new().ok(
        "repos/tailrocks/taskrock/issues?state=open&per_page=100",
        answer,
    );
    let task = item("Task");
    let found = bodies(&gh, &[&task, &task]).expect("bodies");
    assert_eq!(gh.calls().len(), 1, "one request for each repository");
    let numbers: Vec<(u64, &str)> = found.iter().map(|(k, v)| (k.number, v.as_str())).collect();
    assert_eq!(numbers, [(1, "one"), (3, "")]);
}

#[test]
fn bodies_lists_a_repository_once_across_ascii_casing() {
    let gh = FakeGh::new()
        .ok(
            "repos/tailrocks/taskrock/issues?state=open&per_page=100",
            "[[]]",
        )
        .ok(
            "repos/Tailrocks/Taskrock/issues?state=open&per_page=100",
            "[[]]",
        );
    let lower = item("Task");
    let mut mixed = item("Task");
    mixed.link.owner = "Tailrocks".to_owned();
    mixed.link.repo = "Taskrock".to_owned();
    let _found = bodies(&gh, &[&lower, &mixed]).expect("bodies");
    assert_eq!(gh.calls().len(), 1, "one request for each repository");
}
