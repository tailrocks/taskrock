use std::path::Path;
use std::process::Command;

use super::{HEAD, TestResult, folder, invalid, item, project_and_task, valid, write};

const FIRST: &str = "1970-01-03T00:10:00Z";
const SECOND: &str = "1970-01-03T00:20:00Z";
const THIRD: &str = "1970-01-03T00:30:00Z";

#[test]
fn applies_move_continuity_order_reason_and_final_deadline_rules() -> TestResult {
    let scratch = folder()?;
    let root = scratch.path();
    let first = movement(
        "unscheduled",
        FIRST,
        "1970-01-01T00:00:00Z",
        "Set the press time",
    );
    let second = movement(FIRST, SECOND, "1970-01-02T00:00:00Z", "Wait for stock");
    project_and_task(root)?;
    let good = task(Some(SECOND), &[&first, &second]);
    for (text, rule) in [
        (good.replace("Wait for stock", " "), "move"),
        (
            good.replace("1970-01-02T00:00:00Z", "1969-12-31T00:00:00Z"),
            "move",
        ),
        (
            good.replace(
                &format!("from = \"{FIRST}\""),
                &format!("from = \"{THIRD}\""),
            ),
            "move",
        ),
        (
            good.replace(
                &format!("deadline = \"{SECOND}\""),
                &format!("deadline = \"{THIRD}\""),
            ),
            "move-deadline",
        ),
        (good.replace("person:editor", "editor"), "front-matter"),
    ] {
        write(root, "items/task.md", &good)?;
        valid(root)?;
        write(root, "items/task.md", &text)?;
        invalid(root, rule)?;
    }
    let clear = movement(
        SECOND,
        "unscheduled",
        "1970-01-03T00:00:00Z",
        "Stock was cancelled",
    );
    write(
        root,
        "items/task.md",
        &task(None, &[&first, &second, &clear]),
    )?;
    valid(root)?;
    Ok(())
}

#[test]
fn prior_git_tree_allows_renaming_items_and_requires_retirement() -> TestResult {
    let scratch = folder()?;
    let root = scratch.path();
    project_and_task(root)?;
    save(root)?;
    std::fs::rename(root.join("items/task.md"), root.join("items/renamed.md")).expect("rename");
    write(
        root,
        "items/renamed.md",
        &item("T", "Task", "parent = \"P\"").replace("Print T", "Revised title"),
    )?;
    assert_eq!(valid(root)?["items"][1]["id"], "paper-fair/T");
    write(
        root,
        "items/renamed.md",
        &item("T", "Epic", "parent = \"P\""),
    )?;
    invalid(root, "history-type")?;
    std::fs::remove_file(root.join("items/renamed.md")).expect("retire test item");
    invalid(root, "history-retired")?;
    let retired = HEAD.replace("+++\n\n", "retired_keys = [\"T\"]\n+++\n\n");
    write(root, "PLAN.md", &retired)?;
    valid(root)?;
    save(root)?;
    write(root, "items/task.md", &item("T", "Task", "parent = \"P\""))?;
    invalid(root, "retired-key")?;
    std::fs::remove_file(root.join("items/task.md")).expect("retire test item");
    write(root, "PLAN.md", HEAD)?;
    invalid(root, "history-retired")?;
    write(
        root,
        "PLAN.md",
        &retired.replace("paper-fair", "paper-fest"),
    )?;
    invalid(root, "history-id")?;
    Ok(())
}

#[test]
fn prior_git_tree_requires_append_only_history_and_a_move_to_change_a_deadline() -> TestResult {
    let scratch = folder()?;
    let root = scratch.path();
    project_and_task(root)?;
    let first = movement(
        "unscheduled",
        FIRST,
        "1970-01-01T00:00:00Z",
        "Set the press time",
    );
    write(root, "items/task.md", &task(Some(FIRST), &[&first]))?;
    save(root)?;
    let second = movement(FIRST, SECOND, "1970-01-02T00:00:00Z", "Wait for stock");
    write(
        root,
        "items/task.md",
        &task(Some(SECOND), &[&first, &second]),
    )?;
    valid(root)?;
    write(root, "items/task.md", &task(Some(SECOND), &[&second]))?;
    invalid(root, "history-move")?;
    let changed = first.replace("Set the press time", "Change the recorded reason");
    write(
        root,
        "items/task.md",
        &task(Some(SECOND), &[&changed, &second]),
    )?;
    invalid(root, "history-move")?;
    Ok(())
}

#[test]
fn prior_git_tree_compares_deadlines_across_committed_changes() -> TestResult {
    let scratch = folder()?;
    let root = scratch.path();
    let nested = root.join("nested");
    std::fs::create_dir_all(nested.join("items")).expect("nested plan directory");
    write(&nested, "PLAN.md", HEAD)?;
    project_and_task(&nested)?;
    write(&nested, "items/task.md", &task(Some(FIRST), &[]))?;
    save(root)?;
    let first = movement(FIRST, SECOND, "1970-01-02T00:00:00Z", "Wait for stock");
    write(&nested, "items/task.md", &task(Some(SECOND), &[&first]))?;
    valid(&nested)?;
    write(&nested, "items/task.md", &task(Some(THIRD), &[]))?;
    save(root)?;
    invalid(&nested, "history-move")?;
    Ok(())
}

fn task(deadline: Option<&str>, moves: &[&str]) -> String {
    let deadline = deadline.map_or_else(String::new, |date| format!("deadline = \"{date}\"\n"));
    item(
        "T",
        "Task",
        &format!("parent = \"P\"\n{deadline}moves = [{}]", moves.join(", ")),
    )
}

fn movement(from: &str, to: &str, at: &str, reason: &str) -> String {
    format!(
        "{{ from = \"{from}\", to = \"{to}\", at = \"{at}\", by = \"person:editor\", reason = \"{reason}\" }}"
    )
}

pub(super) fn save(root: &Path) -> TestResult {
    git(root, &["init", "--quiet"])?;
    git(root, &["add", "."])?;
    let tree = git(root, &["write-tree"])?;
    let current = Command::new("git")
        .current_dir(root)
        .args(["rev-parse", "--verify", "--quiet", "HEAD"])
        .output()?;
    let mut arguments = vec!["commit-tree", &tree, "-m", "Fixture"];
    let before = String::from_utf8_lossy(&current.stdout);
    if current.status.success() {
        arguments.extend(["-p", before.trim()]);
    }
    let revision = git(root, &arguments)?;
    git(root, &["update-ref", "HEAD", &revision])?;
    Ok(())
}

pub(super) fn git(root: &Path, arguments: &[&str]) -> TestResult<String> {
    let output = Command::new("git")
        .current_dir(root)
        .env("GIT_AUTHOR_NAME", "Print Shop")
        .env("GIT_COMMITTER_NAME", "Print Shop")
        .env("GIT_AUTHOR_EMAIL", "print@example.invalid")
        .env("GIT_COMMITTER_EMAIL", "print@example.invalid")
        .args(arguments)
        .output()?;
    assert!(
        output.status.success(),
        "{arguments:?}: {}",
        String::from_utf8_lossy(&output.stderr)
    );
    Ok(String::from_utf8(output.stdout)?.trim().to_owned())
}

#[test]
fn repaired_front_matter_passes_with_a_broken_origin_baseline() -> TestResult {
    let scratch = folder()?;
    let root = scratch.path();
    project_and_task(root)?;
    write(
        root,
        "PLAN.md",
        &HEAD.replace("version = 1", "version = 1\nbogus = 1"),
    )?;
    write(
        root,
        "items/task.md",
        &task(Some(FIRST), &[]).replace("parent =", "bogus = 1\nparent ="),
    )?;
    save(root)?;
    let broken = git(root, &["rev-parse", "HEAD"])?;
    git(root, &["update-ref", "refs/remotes/origin/main", &broken])?;
    write(root, "PLAN.md", HEAD)?;
    write(root, "items/task.md", &task(Some(FIRST), &[]))?;
    save(root)?;
    valid(root)?;
    save(root)?;
    valid(root)?;
    write(root, "items/task.md", &task(Some(SECOND), &[]))?;
    invalid(root, "history-move")?;
    Ok(())
}

#[test]
fn history_retains_baseline_deadline_when_unrelated_fields_are_broken() -> TestResult {
    let scratch = folder()?;
    let root = scratch.path();
    project_and_task(root)?;
    write(
        root,
        "items/task.md",
        &task(Some(FIRST), &[]).replace("planned", "not-a-status"),
    )?;
    save(root)?;
    write(root, "items/task.md", &task(Some(SECOND), &[]))?;
    invalid(root, "history-move")?;
    Ok(())
}

#[test]
fn relative_plan_roots_and_hook_environment_keep_history() -> TestResult {
    let scratch = folder()?;
    let root = scratch.path();
    let docs = root.join("docs");
    let nested = docs.join("plan");
    std::fs::create_dir_all(nested.join("items"))?;
    write(&nested, "PLAN.md", HEAD)?;
    project_and_task(&nested)?;
    write(&nested, "items/task.md", &task(Some(FIRST), &[]))?;
    save(root)?;
    write(&nested, "items/task.md", &task(Some(SECOND), &[]))?;
    let outputs = [
        check_from(&docs, "plan", false)?,
        check_from(&nested, ".", false)?,
        check_from(&nested, nested.to_str().ok_or("UTF-8 test path")?, true)?,
    ];
    for output in outputs {
        assert_eq!(output.status.code(), Some(1), "{output:?}");
        assert!(String::from_utf8(output.stdout)?.contains("[history-move]"));
    }
    Ok(())
}

fn check_from(cwd: &Path, plan: &str, hook_env: bool) -> std::io::Result<std::process::Output> {
    let mut command = Command::new(env!("CARGO_BIN_EXE_taskrock"));
    if hook_env {
        command
            .env("GIT_DIR", "missing.git")
            .env("GIT_WORK_TREE", ".");
    }
    command.current_dir(cwd).args(["check", plan]).output()
}

#[test]
fn a_shallow_checkout_without_the_parent_reports_unchecked_history() -> TestResult {
    let scratch = folder()?;
    let root = scratch.path();
    project_and_task(root)?;
    write(root, "items/task.md", &task(Some(FIRST), &[]))?;
    save(root)?;
    write(root, "items/task.md", &task(Some(SECOND), &[]))?;
    save(root)?;
    let clone = folder()?;
    git(
        clone.path(),
        &[
            "clone",
            "--quiet",
            "--depth",
            "1",
            "--no-local",
            root.to_str().ok_or("UTF-8 test path")?,
            "checkout",
        ],
    )?;
    let report = invalid(&clone.path().join("checkout"), "history-read")?;
    assert_eq!(report["history"], "incomplete");
    Ok(())
}

#[test]
fn a_dated_milestone_can_start_tracking_a_task() -> TestResult {
    let scratch = folder()?;
    let root = scratch.path();
    project_and_task(root)?;
    write(root, "items/task.md", &task(Some(SECOND), &[]))?;
    write(
        root,
        "items/milestone.md",
        &item(
            "M",
            "Milestone",
            &format!("parent = \"P\"\ndeadline = \"{SECOND}\""),
        ),
    )?;
    save(root)?;
    write(
        root,
        "items/milestone.md",
        &item("M", "Milestone", "parent = \"P\"\ntracks = \"T\""),
    )?;
    let report = valid(root)?;
    assert_eq!(report["history"], "checked");
    assert_eq!(report["items"][0]["deadline"], SECOND);
    Ok(())
}

#[path = "history_repairs.rs"]
mod repairs;
