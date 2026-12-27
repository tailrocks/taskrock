use std::path::Path;

use serde_json::{Value, json};

use super::collection::{assert_none, collection, plan, put, report};
use super::{TestResult, cli, copy_directory, folder, valid, write};

const DONE: &str = "status = \"done\"\nseen = {by=\"person:editor\", at=\"2027-01-02T09:00:00Z\", proof=\"make proof passed\"}";

#[test]
fn every_right_plan_passes() -> TestResult {
    let mut wrong = Vec::new();
    for case in collection()?.right_plans {
        let report = plan(&case.after)?;
        if report["complete"] != true {
            wrong.push(format!("{}: {}", case.why, report["findings"]));
        }
    }
    assert_none("right plans refused", &wrong);
    Ok(())
}

#[test]
fn the_example_files_of_the_format_pass_with_windows_line_ends_too() -> TestResult {
    let scratch = folder()?;
    let root = scratch.path();
    let source = Path::new(env!("CARGO_MANIFEST_DIR")).join("fixtures/plan-markdown/paper-fair");
    std::fs::remove_dir(root.join("items"))?;
    copy_directory(&source, root)?;
    let first = report(root)?;
    assert_eq!(first["complete"], true, "{first:#}");
    assert_eq!(first["items"][3]["key"], "T-Count");
    assert_eq!(
        first["items"][3]["schemas"].as_array().map(Vec::len),
        Some(4)
    );
    assert_eq!(first["items"][3]["unsupported_engines"], json!(["linear"]));
    for file in ["PLAN.md", "items/T-Count.md"] {
        let text = std::fs::read_to_string(root.join(file))?;
        write(root, file, &text.replace('\n', "\r\n"))?;
    }
    let second = report(root)?;
    assert_eq!(second["complete"], true, "{second:#}");
    Ok(())
}

#[test]
fn a_tracked_milestone_may_leave_out_its_status() -> TestResult {
    let scratch = folder()?;
    let root = scratch.path();
    put(
        root,
        &[("M", "Milestone", "tracks = \"T\""), ("T", "Task", DONE)],
    )?;
    let text = std::fs::read_to_string(root.join("items/M.md"))?;
    write(
        root,
        "items/M.md",
        &text.replace("status = \"planned\"\n", ""),
    )?;
    let report = report(root)?;
    assert_eq!(report["complete"], true, "{report:#}");
    assert_eq!(report["items"][0]["declared_status"], Value::Null);
    assert_eq!(report["items"][0]["status"], "done");
    Ok(())
}

#[test]
fn unknown_engine_data_is_whole_and_shown_as_unsupported() -> TestResult {
    let scratch = folder()?;
    let root = scratch.path();
    put(
        root,
        &[(
            "T",
            "Task",
            "[engines.github]\nissue = {number=1}\n[engines.jira]\nsprint = 4\nissue = {iid=7, labels=[\"ink\"]}",
        )],
    )?;
    let task = &valid(root)?["items"][1];
    assert_eq!(task["unsupported_engines"], json!(["jira"]));
    assert_eq!(
        task["engines"]["jira"],
        json!({"sprint": 4, "issue": {"iid": 7, "labels": ["ink"]}})
    );
    let output = cli(root, &[])?;
    assert_eq!(output.status.code(), Some(0));
    assert_eq!(
        String::from_utf8(output.stdout)?,
        "OK 2 items\nunsupported engines: jira\n"
    );
    Ok(())
}

#[test]
fn a_tracked_milestones_own_moves_stand_beside_the_ones_of_its_task() -> TestResult {
    let report = plan(&[
        (
            "M".to_owned(),
            "Milestone".to_owned(),
            "tracks = \"T\"\nmoves = [<jan to feb>]".to_owned(),
        ),
        (
            "T".to_owned(),
            "Task".to_owned(),
            "deadline = \"@mar\"\nmoves = [<feb to mar>]".to_owned(),
        ),
    ])?;
    assert_eq!(report["complete"], true, "{report:#}");
    let (milestone, task) = (&report["items"][0], &report["items"][2]);
    assert_eq!(milestone["moves"], task["moves"]);
    assert_eq!(
        milestone["tracking_moves"][0]["to"],
        "2027-02-20T16:00:00+07:00"
    );
    assert_eq!(task["tracking_moves"], json!([]));
    Ok(())
}
