use std::path::Path;

use serde_json::{Value, json};

use super::collection::{Entry, assert_none, plan, put, report};
use super::{TestResult, cli, copy_directory, folder, valid, write};

const DONE: &str = "status = \"done\"\nseen = {by=\"person:editor\", at=\"2027-01-02T09:00:00Z\", proof=\"make proof passed\"}";

const PLANS: &[(&str, &[Entry])] = &[
    (
        "work without a repository stays local",
        &[("T", "Task", "")],
    ),
    (
        "an epic may belong to an epic",
        &[("E", "Epic", ""), ("F", "Epic", "parent = \"E\"")],
    ),
    (
        "a repository may sit in nested groups",
        &[(
            "T",
            "Task",
            "repo = \"group/sub/project\"\nrepos = [\"ink-coop/press\"]",
        )],
    ),
    (
        "a wave on the item overrides its milestone",
        &[
            ("M", "Milestone", "wave = 1"),
            ("T", "Task", "milestone = \"M\"\nwave = 2"),
        ],
    ),
    (
        "a finished prerequisite clears a declared block",
        &[
            ("A", "Task", DONE),
            ("T", "Task", "status = \"blocked\"\nblocked_by = [\"A\"]"),
        ],
    ),
    (
        "a hold is a reason to be blocked",
        &[(
            "T",
            "Task",
            "status = \"blocked\"\nhold = \"Wait for paper\"",
        )],
    ),
    (
        "a first assignment and a clearing are moves",
        &[(
            "T",
            "Task",
            "moves = [{from=\"unscheduled\", to=\"2027-02-20T16:00:00+07:00\", by=\"person:editor\", at=\"2027-01-01T09:00:00Z\", reason=\"Plan it\"}, {from=\"2027-02-20T16:00:00+07:00\", to=\"unscheduled\", by=\"person:editor\", at=\"2027-01-02T09:00:00Z\", reason=\"No paper\"}]",
        )],
    ),
    (
        "a tracked milestone inherits its status",
        &[
            ("M", "Milestone", "status = \"done\"\ntracks = \"T\""),
            ("T", "Task", DONE),
        ],
    ),
    (
        "a tracked milestone may declare an old block",
        &[
            ("M", "Milestone", "status = \"blocked\"\ntracks = \"T\""),
            ("T", "Task", ""),
        ],
    ),
    (
        "one milestone is bound in each repository",
        &[(
            "M",
            "Milestone",
            "[engines.github]\nmilestone = [{number=3, repo=\"paper-mill/catalog\"}, {number=4, repo=\"ink-coop/press\"}]",
        )],
    ),
    (
        "one milestone binding needs no repository",
        &[(
            "M",
            "Milestone",
            "[engines.github]\nmilestone = {number=3, url=\"https://github.com/ink-coop/press/milestone/3\"}",
        )],
    ),
    (
        "a refresh writes what it observed",
        &[(
            "T",
            "Task",
            "status = \"in-work\"\n[engines.github]\nissue = {number=42}\n[engines.github.observed]\nissue_state = \"open\"\npull = 51\nhead = \"abc1234\"\nchecks = \"pending\"",
        )],
    ),
    (
        "observed blockers, dates and check runs are GitHub's",
        &[(
            "T",
            "Task",
            "[engines.github.observed]\nblocked_by = [41]\nmilestone = {number=3, state=\"open\"}\ndeadline = \"2027-02-20\"\nchecks = [{name=\"proof\", started_at=\"2027-02-01T09:00:00Z\"}]",
        )],
    ),
    (
        "a publish records every published field",
        &[(
            "T",
            "Task",
            "[engines.github.base]\ntitle = \"Print\"\nbody = \"Text\"\ntype = \"Task\"\nparent = \"P\"\nblocked_by = [\"A\"]\nmilestone = \"M\"\nstatus = \"planned\"\nsize = 2\nproject = 7\nagent = \"Owner\"\ndescription = \"First copy\"\ndeadline = \"2027-02-20T16:00:00+07:00\"",
        )],
    ),
    (
        "an unknown engine keeps a scalar",
        &[(
            "T",
            "Task",
            "[engines.jira]\nsprint = 4\nkey = \"INK-9\"\nstatus = \"To do\"",
        )],
    ),
    (
        "an unknown engine keeps its own reference shape",
        &[(
            "T",
            "Task",
            "[engines.gitlab]\nissue = {number=4, iid=7, title=\"Print\"}\nmilestone = {iid=3}",
        )],
    ),
    (
        "an unknown engine keeps lists and nested tables",
        &[(
            "T",
            "Task",
            "[engines.future]\nunknown = [1, 2, 3]\n[engines.future.nested]\nother = true\n[[engines.future.list]]\ndeep = {value=1.5}",
        )],
    ),
    (
        "an unknown engine may number its milestone",
        &[("T", "Task", "[engines.gitlab]\nmilestone = 3")],
    ),
    (
        "an unknown engine has a base and observations too",
        &[(
            "T",
            "Task",
            "[engines.gitlab.base]\ndeadline = \"2027-02-20\"\nblocked_by = []\nmilestone = \"M\"\nweight = 3\n[engines.gitlab.observed]\nmilestone = \"M\"\nlabels = [\"ink\"]",
        )],
    ),
    (
        "an unknown engine may be a single value",
        &[("T", "Task", "[engines]\njira = \"INK-9\"")],
    ),
    (
        "the last refresh is stored in the plan head",
        &[(
            "PLAN",
            "Raw",
            "+++\nversion = 1\nid = \"paper-fair\"\nzone = \"Asia/Bangkok\"\nlast_success = \"2027-02-08T14:02:00+07:00\"\n+++\nPrint.\n",
        )],
    ),
];

#[test]
fn every_right_plan_passes() -> TestResult {
    let mut wrong = Vec::new();
    for (why, entries) in PLANS {
        let report = plan(entries)?;
        if report["complete"] != true {
            wrong.push(format!("{why}: {}", report["findings"]));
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
