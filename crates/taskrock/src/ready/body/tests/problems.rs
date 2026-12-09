use super::super::{build_problems, named_files};
use super::{TASK, item};
use crate::config::default;

#[test]
fn a_complete_task_has_no_build_problems() {
    assert_eq!(
        build_problems(&item("Task"), TASK, &default()),
        [] as [&str; 0]
    );
}

#[test]
fn a_bug_in_todo_without_cause_has_a_problem() {
    let body = TASK.replace("## Outcome", "## What happens")
        + "\n## Expected\n\nx\n\n## How to reproduce\n\nx\n\n## Environment\n\nx\n";
    let found = build_problems(&item("Bug"), &body, &default());
    assert_eq!(found, ["the section ## Cause is missing"]);
}

#[test]
fn an_owner_task_uses_the_owner_format() {
    let mut owned = item("Task");
    owned.routing.set("Agent", "Owner");
    let found = build_problems(&owned, TASK, &default());
    assert!(
        found.iter().any(|line| line.contains("## Question")),
        "{found:?}"
    );
}

#[test]
fn named_files_takes_paths_from_decisions_only() {
    let body = "## Outcome\n\n`other/x.rs`\n\n## Decisions already made\n\n\
        Edit `crates/taskrock/src/ready.rs` and `src/ready/body.rs`, not `a b/c.rs`,\n\
        `Cargo.toml`, `src/ready` or `dir/`. Open `crates/taskrock/src/ready.rs` `unpaired/x.rs\n\
        ```rust\n/// `fenced/in.rs`\n```\n\n## Steps\n\n`later/y.rs`\n";
    let found: Vec<String> = named_files(body).into_iter().collect();
    assert_eq!(found, ["crates/taskrock/src/ready.rs", "src/ready/body.rs"]);
}
