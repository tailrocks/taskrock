use std::collections::BTreeMap;

use super::{TASK, item, link, listed, numbered};
use crate::ready::is_candidate;

#[test]
fn a_body_that_breaks_its_format_is_not_ready() {
    let task = item("Task");
    let broken = BTreeMap::from([(link(1), "## Outcome\n\nx\n".to_owned())]);
    let found = listed(&[&task], &broken);
    assert_eq!(found.ready.len(), 0);
    assert_eq!(
        found.problems[0],
        "https://github.com/tailrocks/taskrock/issues/1 breaks the Task format: the section ## Decisions already made is missing"
    );
}

#[test]
fn a_feature_without_children_is_built_like_a_task() {
    let mut feature = item("Feature");
    let thin = BTreeMap::from([(link(1), "## Outcome\n".to_owned())]);
    let found = listed(&[&feature], &thin);
    assert_eq!(found.ready.len(), 0);
    assert!(found.problems[0].ends_with("Feature format: the section ## Problem is missing"));
    feature.children = 1;
    assert!(!is_candidate(&feature));
}

#[test]
fn two_ready_tasks_that_name_one_file_get_a_warning() {
    let (first, second, third) = (item("Task"), numbered(2), numbered(3));
    let named = TASK.replace(
        "None.\n\n## Steps",
        "Edit `crates/taskrock/src/ready.rs`.\n\n## Steps",
    );
    let mut bodies = BTreeMap::from([(link(3), TASK.to_owned())]);
    bodies.insert(link(1), named.clone());
    bodies.insert(link(2), named);
    let found = listed(&[&second, &first, &third], &bodies);
    assert_eq!(found.ready.len(), 3);
    assert_eq!(
        found.problems,
        [
            "crates/taskrock/src/ready.rs is named by https://github.com/tailrocks/taskrock/issues/1, https://github.com/tailrocks/taskrock/issues/2. Build them one after another"
        ]
    );
}
