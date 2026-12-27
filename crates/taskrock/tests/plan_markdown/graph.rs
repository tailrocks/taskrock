use std::path::Path;

use serde_json::Value;

use super::{
    BODY, HEAD, TestResult, at, folder, invalid, item, json, project_and_task, valid, write,
};

#[test]
fn checks_parent_types_and_completion_cycles() -> TestResult {
    let scratch = folder()?;
    let root = scratch.path();
    for (kind, extra, rule) in [
        ("Project", "parent = \"P\"", "parent"),
        ("Epic", "", "parent"),
        ("Task", "", "parent"),
        ("Milestone", "", "parent"),
        ("Task", "parent = \"missing\"", "parent"),
        ("Epic", "parent = \"T\"", "self-link"),
        ("Task", "parent = \"M\"", "parent"),
        ("Milestone", "parent = \"E\"", "parent"),
        (
            "Task",
            "parent = \"P\"\nblocked_by = [\"P\"]",
            "dependency-cycle",
        ),
        (
            "Task",
            "parent = \"P\"\nblocked_by = [\"M\"]",
            "dependency-cycle",
        ),
    ] {
        write(root, "items/project.md", &item("P", "Project", ""))?;
        write(root, "items/epic.md", &item("E", "Epic", "parent = \"P\""))?;
        write(
            root,
            "items/milestone.md",
            &item("M", "Milestone", "parent = \"P\"\ntracks = \"T\""),
        )?;
        write(
            root,
            "items/task.md",
            &item("T", "Task", "parent = \"E\"\nmilestone = \"M\""),
        )?;
        valid(root)?;
        write(root, "items/task.md", &item("T", kind, extra))?;
        invalid(root, rule)?;
    }
    Ok(())
}

#[test]
fn checks_membership_tracks_blockers_and_wave_override() -> TestResult {
    let scratch = folder()?;
    let root = scratch.path();
    project_and_task(root)?;
    write(
        root,
        "items/milestone.md",
        &item("M", "Milestone", "parent = \"P\"\nwave = 2"),
    )?;
    write(
        root,
        "items/extra.md",
        &item("Prior", "Task", "parent = \"P\"\nwave = 3"),
    )?;
    for (head, rule) in [
        ("milestone = \"P\"", "milestone"),
        ("tracks = \"Prior\"", "tracks"),
        ("blocked_by = [\"Unknown\"]", "missing-blocker"),
        ("blocked_by = [\"T\"]", "self-link"),
        ("blocked_by = [\"Prior\", \"Prior\"]", "duplicate-blocker"),
        ("milestone = \"M\"\nblocked_by = [\"Prior\"]", "later-wave"),
    ] {
        write(
            root,
            "items/task.md",
            &item(
                "T",
                "Task",
                "parent = \"P\"\nmilestone = \"M\"\nwave = 3\nblocked_by = [\"Prior\"]",
            ),
        )?;
        let report = valid(root)?;
        assert_eq!(by_key(&report, "T")?["wave"], 3);
        assert_eq!(
            by_key(&report, "T")?["waiting_on"],
            serde_json::json!(["Prior"])
        );
        assert_eq!(
            by_key(&report, "Prior")?["blocks"],
            serde_json::json!(["T"])
        );
        write(
            root,
            "items/task.md",
            &item("T", "Task", &format!("parent = \"P\"\n{head}")),
        )?;
        invalid(root, rule)?;
    }
    write(
        root,
        "items/task.md",
        &item("T", "Task", "parent = \"P\"\nmilestone = \"M\""),
    )?;
    write(
        root,
        "items/milestone.md",
        &item("M", "Milestone", "parent = \"P\"\ntracks = \"P\""),
    )?;
    invalid(root, "tracks")?;
    Ok(())
}

#[test]
fn blocked_status_restores_work_after_prerequisite_completion() -> TestResult {
    let scratch = folder()?;
    let root = scratch.path();
    project_and_task(root)?;
    write(
        root,
        "items/prior.md",
        &item("Prior", "Task", "parent = \"P\""),
    )?;
    write(
        root,
        "items/task.md",
        &item(
            "T",
            "Task",
            "parent = \"P\"\nblocked_by = [\"Prior\"]\nstarted_at = \"2027-01-01T10:30:00Z\"",
        )
        .replace("status = \"planned\"", "status = \"blocked\""),
    )?;
    assert_eq!(by_key(&valid(root)?, "T")?["status"], "blocked");
    write(
        root,
        "items/prior.md",
        &verified("Prior", "Task", "parent = \"P\""),
    )?;
    let report = valid(root)?;
    assert_eq!(by_key(&report, "T")?["status"], "in-work");
    assert_eq!(by_key(&report, "T")?["waiting_on"], serde_json::json!([]));

    write(
        root,
        "items/task.md",
        &item(
            "T",
            "Task",
            "parent = \"P\"\nhold = \"The press is out of paper\"",
        ),
    )?;
    assert_eq!(by_key(&valid(root)?, "T")?["status"], "blocked");
    write(
        root,
        "items/task.md",
        &item("T", "Task", "parent = \"P\"\nhold = \" \""),
    )?;
    invalid(root, "hold")?;
    Ok(())
}

#[test]
fn tracks_inherits_proof_deadline_and_status_while_late_uses_the_clock() -> TestResult {
    let scratch = folder()?;
    let root = scratch.path();
    project_and_task(root)?;
    let task = "parent = \"P\"\nmilestone = \"M\"\ndeadline = \"1970-01-01T07:00:10+07:00\"";
    write(
        root,
        "items/milestone.md",
        &item("M", "Milestone", "parent = \"P\"\ntracks = \"T\""),
    )?;
    write(root, "items/task.md", &item("T", "Task", task))?;
    let on_time = json(root, at(10))?;
    assert_eq!(by_key(&on_time, "T")?["late"], false);
    let overdue = json(root, at(11))?;
    assert_eq!(by_key(&overdue, "T")?["late"], true);
    assert_eq!(by_key(&overdue, "M")?["late"], true);
    assert_eq!(
        by_key(&overdue, "M")?["deadline"],
        "1970-01-01T07:00:10+07:00"
    );
    write(root, "items/task.md", &verified("T", "Task", task))?;
    let done = json(root, at(11))?;
    assert_eq!(done["complete"], true, "{done:#}");
    assert_eq!(by_key(&done, "M")?["status"], "done");
    assert_eq!(by_key(&done, "M")?["late"], false);
    assert_eq!(by_key(&done, "M")?["seen"], by_key(&done, "T")?["seen"]);
    assert_eq!(by_key(&done, "M")?["evidence"], "witnessed");
    write(
        root,
        "items/milestone.md",
        &item(
            "M",
            "Milestone",
            "parent = \"P\"\ntracks = \"T\"\ndeadline = \"1970-01-01T07:00:11+07:00\"",
        ),
    )?;
    invalid(root, "tracks-override")?;
    Ok(())
}

#[test]
fn validates_required_heads_typed_owners_proof_and_done_when() -> TestResult {
    let scratch = folder()?;
    let root = scratch.path();
    let open = item("T", "Task", "parent = \"P\"");
    project_and_task(root)?;
    for (from, to, rule) in [
        ("key = \"T\"", "key = \"T_\"", "key"),
        ("key = \"T\"", "", "front-matter"),
        ("type = \"Task\"", "type = \"Story\"", "front-matter"),
        ("title = \"Print T\"", "title = \" \"", "title"),
        ("title = \"Print T\"", "", "front-matter"),
        ("status = \"planned\"", "status = \"done\"", "seen"),
        ("status = \"planned\"", "", "front-matter"),
        (
            "confidence = \"at-risk\"",
            "confidence = \"unmeasured\"",
            "front-matter",
        ),
        ("confidence = \"at-risk\"", "", "front-matter"),
        (
            "parent = \"P\"",
            "parent = \"P\"\nowners = [\"editor\"]",
            "front-matter",
        ),
        (
            "`make proof` prints a numbered booklet.",
            "`make proof`",
            "done-when",
        ),
        (
            BODY,
            "## Done when\n\n```md\n- [ ] `make proof` prints a booklet.\n```",
            "done-when",
        ),
    ] {
        write(root, "items/task.md", &open)?;
        valid(root)?;
        write(root, "items/task.md", &open.replace(from, to))?;
        invalid(root, rule)?;
    }
    write(root, "items/project.md", &verified("P", "Project", ""))?;
    write(root, "items/task.md", &open)?;
    invalid(root, "done-prerequisite")?;
    write(
        root,
        "items/task.md",
        &verified("T", "Task", "parent = \"P\""),
    )?;
    valid(root)?;
    Ok(())
}

fn by_key<'a>(report: &'a Value, key: &str) -> TestResult<&'a Value> {
    report["items"]
        .as_array()
        .ok_or("missing items array")?
        .iter()
        .find(|item| item["key"] == key)
        .ok_or_else(|| format!("missing item {key}").into())
}

fn verified(key: &str, kind: &str, fields: &str) -> String {
    item(key, kind, &format!("{fields}\nseen = {{ by = \"person:editor\", at = \"1970-01-01T00:00:00Z\", proof = \"The proof check passed\" }}")).replace("planned", "done").replace("- [ ]", "- [x]")
}

#[test]
fn pin_validates_each_organization_and_keeps_unassigned_work_local() -> TestResult {
    let scratch = folder()?;
    let root = scratch.path();
    write(
        root,
        "items/project.md",
        &item("P", "Project", "repo = \"paper-mill/catalog\""),
    )?;
    write(
        root,
        "items/task.md",
        &item("T", "Task", "parent = \"P\"\nrepo = \"ink-coop/press\""),
    )?;
    write(root, "items/local.md", &item("Local", "Project", ""))?;
    let pins = HEAD.replace(
        "+++\n\n",
        "[configs]\npaper-mill = \"paper.toml\"\nink-coop = \"ink.toml\"\n+++\n\n",
    );
    write(root, "PLAN.md", &pins)?;
    write(root, "paper.toml", &config("catalog"))?;
    write(root, "ink.toml", &config("press"))?;
    let report = valid(root)?;
    assert_eq!(by_key(&report, "Local")?["repo"], Value::Null);
    assert_eq!(by_key(&report, "T")?["repo"], "ink-coop/press");
    write(root, "ink.toml", &config("catalog"))?;
    invalid(root, "repo-config")?;
    write(root, "ink.toml", &config("press"))?;
    write(root, "PLAN.md", &pins.replace("ink.toml", "../ink.toml"))?;
    invalid(root, "path")?;
    write(root, "PLAN.md", &pins)?;
    write(
        root,
        "items/task.md",
        &item("T", "Task", "parent = \"P\"\nrepo = \"Paper-Mill/Catalog\""),
    )?;
    invalid(root, "repo-case")?;
    write(
        root,
        "items/task.md",
        &item(
            "T",
            "Task",
            "parent = \"P\"\nrepo = \"paper-mill/../press\"",
        ),
    )?;
    invalid(root, "repo")?;
    Ok(())
}

fn config(repo: &str) -> String {
    const TYPES: &str = r#"
[[issue_type]]
name = "Initiative"
file = []
build = []

[[issue_type]]
name = "Epic"
file = []
build = []

[[issue_type]]
name = "Task"
file = []
build = []

[[issue_type]]
name = "Bug"
file = []
build = []

[[issue_type]]
name = "Feature"
file = []
build = []
"#;
    format!(
        "version = 1\n[[project]]\nkey = \"Work\"\ntitle = \"Delivery\"\nkind = \"delivery\"\nrepos = [\"{repo}\"]\n{TYPES}"
    )
}

#[test]
fn optional_routing_and_engine_values_stay_separate_from_owners_and_evidence() -> TestResult {
    let scratch = folder()?;
    let root: &Path = scratch.path();
    let expanded = item(
        "P",
        "Project",
        "owners = [\"person:editor\"]\nagent = \"builder\"\nreview_agent = \"proofreader\"\n[engines.future]\npulls = [{number=1}, {number=2}, {number=3}]",
    ) + "\n## Evidence\nSource S1. Decision D1.\n\n## Reviews\nPending separate approval.\n";
    write(root, "items/project.md", &expanded)?;
    let report = valid(root)?;
    let project = by_key(&report, "P")?;
    assert_eq!(project["owners"], serde_json::json!(["person:editor"]));
    assert_eq!(project["routing"]["agent"], "builder");
    assert_eq!(project["routing"]["review_agent"], "proofreader");
    assert_eq!(
        project["engines"]["future"]["pulls"],
        serde_json::json!([{"number":1}, {"number":2}, {"number":3}])
    );
    assert!(
        project["body"]
            .as_str()
            .expect("body")
            .contains("Decision D1")
    );
    assert_eq!(project["seen"], Value::Null);
    write(
        root,
        "items/project.md",
        &expanded.replace(
            "pulls = [{number=1}, {number=2}, {number=3}]",
            "unknown = [1, 2, 3]",
        ),
    )?;
    invalid(root, "engine-field")?;
    Ok(())
}
