use std::path::Path;
use std::process::Command;

use serde_json::Value;

use crate::{at, json};

use super::{
    TestResult, folder, git, invalid, item, movement, project_and_task, save, task, valid, write,
};

#[test]
fn changing_the_source_of_a_milestone_date_requires_a_move() -> TestResult {
    let february = "2027-02-09T16:00:00+07:00";
    let march = "2027-03-30T16:00:00+07:00";
    let later = "2030-01-01T16:00:00+07:00";
    for (before, after) in [
        (format!("deadline = \"{february}\""), "tracks = \"T\""),
        ("tracks = \"T\"".to_owned(), "tracks = \"U\""),
        (
            "tracks = \"T\"".to_owned(),
            "deadline = \"2030-01-01T16:00:00+07:00\"",
        ),
    ] {
        let scratch = folder()?;
        let root = scratch.path();
        project_and_task(root)?;
        write(root, "items/task.md", &task(Some(march), &[]))?;
        write(
            root,
            "items/other.md",
            &item(
                "U",
                "Task",
                &format!("parent = \"P\"\ndeadline = \"{later}\""),
            ),
        )?;
        milestone(root, &before)?;
        save(root)?;
        valid(root)?;
        milestone(root, after)?;
        let report = json(root, at(0))?;
        assert!(
            report["findings"]
                .as_array()
                .expect("findings")
                .iter()
                .any(|finding| {
                    finding["rule"] == "history-move"
                        && finding["source"]["file"] == "items/milestone.md"
                }),
            "tracking changed the date: {report:#}"
        );
    }
    Ok(())
}

#[test]
fn tracked_milestone_inherits_a_newly_recorded_deadline_move() -> TestResult {
    let scratch = folder()?;
    let root = scratch.path();
    let first = "2027-02-09T16:00:00+07:00";
    let second = "2027-03-30T16:00:00+07:00";
    project_and_task(root)?;
    write(root, "items/task.md", &task(Some(first), &[]))?;
    milestone(root, &format!("deadline = \"{first}\""))?;
    save(root)?;
    let change = movement(first, second, "2027-02-08T09:00:00+07:00", "Wait for paper");
    write(root, "items/task.md", &task(Some(second), &[&change]))?;
    milestone(root, "tracks = \"T\"")?;
    let report = valid(root)?;
    assert_eq!(report["items"][0]["moves"][0]["from"], first);
    assert_eq!(report["items"][0]["deadline"], second);
    Ok(())
}

#[test]
fn missing_git_is_only_an_error_when_the_plan_has_a_git_ancestor() -> TestResult {
    let scratch = folder()?;
    let empty_path = folder()?;
    let root = scratch.path().join("plan");
    std::fs::create_dir_all(root.join("items"))?;
    write(&root, "PLAN.md", super::HEAD)?;
    project_and_task(&root)?;
    let run = || -> TestResult<_> {
        let output = Command::new(env!("CARGO_BIN_EXE_taskrock"))
            .args(["check", "--json"])
            .arg(&root)
            .env("PATH", empty_path.path())
            .output()?;
        let json: Value = serde_json::from_slice(&output.stdout)?;
        Ok((output.status.code(), json))
    };
    let (plain_exit, plain) = run()?;
    git(scratch.path(), &["init", "--quiet"])?;
    let (git_exit, checkout) = run()?;
    assert_eq!(plain["history"], "unavailable");
    assert_eq!(plain_exit, Some(0));
    assert_eq!(checkout["history"], "incomplete");
    assert_eq!(git_exit, Some(1));
    assert_eq!(checkout["findings"][0]["rule"], "history-read");
    Ok(())
}

#[test]
fn skipped_baseline_entries_are_named_and_history_is_incomplete() -> TestResult {
    let scratch = folder()?;
    let root = scratch.path();
    project_and_task(root)?;
    write(root, "items/bad-front.md", "not front matter")?;
    write(
        root,
        "items/bad-key.md",
        &item("Q", "Project", "").replace("key = \"Q\"", "key = 1"),
    )?;
    write(
        root,
        "items/bad-date.md",
        &item("R", "Project", "deadline = \"tomorrow\""),
    )?;
    std::fs::write(root.join("items/bad-bytes.md"), [0xff])?;
    #[cfg(unix)]
    std::os::unix::fs::symlink("project.md", root.join("items/bad-link.md"))?;
    save(root)?;
    for name in ["bad-front", "bad-key", "bad-date", "bad-bytes"] {
        std::fs::remove_file(root.join(format!("items/{name}.md")))?;
    }
    #[cfg(unix)]
    std::fs::remove_file(root.join("items/bad-link.md"))?;
    write(root, "items/bad-date.md", &item("R", "Project", ""))?;
    write(
        root,
        "items/task.md",
        &task(Some("2027-02-09T16:00:00+07:00"), &[]),
    )?;
    let report = invalid(root, "history-read")?;
    assert_eq!(report["history"], "incomplete");
    let findings = report["findings"].as_array().expect("findings");
    assert!(findings.iter().any(|finding| {
        finding["rule"] == "history-move" && finding["source"]["file"] == "items/task.md"
    }));
    let paths = ["bad-front", "bad-key", "bad-date", "bad-bytes"];
    for name in paths.into_iter().chain(cfg!(unix).then_some("bad-link")) {
        let path = format!("items/{name}.md");
        assert!(
            findings.iter().any(|finding| {
                finding["rule"] == "history-read" && finding["source"]["file"] == path
            }),
            "missing {path}: {report:#}"
        );
    }
    Ok(())
}

fn milestone(root: &Path, field: &str) -> TestResult {
    write(
        root,
        "items/milestone.md",
        &item("M", "Milestone", &format!("parent = \"P\"\n{field}")),
    )?;
    Ok(())
}
