use std::fs;

use super::{
    BODY, TestResult, at, cli, folder, invalid, item, json, project_and_task, valid, write,
};

#[test]
fn reserved_item_keys_inside_engine_tables_are_reported() -> TestResult {
    let scratch = folder()?;
    let root = scratch.path();
    let fields = [
        "blocked_by",
        "deadline",
        "moves",
        "seen",
        "hold",
        "started_at",
        "wave",
        "milestone",
        "tracks",
    ];
    for key in fields {
        for prefix in [
            "[engines.future]",
            "[engines.future.nested]",
            "[[engines.future.list]]",
        ] {
            let task = item("P", "Project", &format!("{prefix}\n{key} = \"misplaced\""));
            write(root, "items/project.md", &task)?;
            invalid(root, "engine-field")?;
        }
    }
    Ok(())
}

#[test]
fn markdown_extension_variants_are_reported() -> TestResult {
    let scratch = folder()?;
    let root = scratch.path();
    for name in ["items/P.MD", "items/P.markdown"] {
        write(root, name, &item("P", "Project", ""))?;
        invalid(root, "item-extension")?;
        fs::remove_file(root.join(name))?;
    }
    Ok(())
}

#[test]
fn a_missing_items_directory_is_reported() -> TestResult {
    let scratch = folder()?;
    let root = scratch.path();
    fs::rename(root.join("items"), root.join("item"))?;
    invalid(root, "path")?;
    Ok(())
}

#[test]
fn blocked_requires_a_reason_and_clears_when_the_prerequisite_finishes() -> TestResult {
    let scratch = folder()?;
    let root = scratch.path();
    project_and_task(root)?;
    let blocked =
        item("T", "Task", "parent = \"P\"").replace("status = \"planned\"", "status = \"blocked\"");
    write(root, "items/task.md", &blocked)?;
    invalid(root, "blocked-status")?;

    write(
        root,
        "items/prior.md",
        &done("Prior", "person:editor", "1970-01-01T00:00:00Z"),
    )?;
    write(
        root,
        "items/task.md",
        &blocked.replace("parent = \"P\"", "parent = \"P\"\nblocked_by = [\"Prior\"]"),
    )?;
    let report = valid(root)?;
    assert_eq!(report["items"][2]["declared_status"], "blocked");
    assert_eq!(report["items"][2]["status"], "planned");
    assert_eq!(report["items"][2]["waiting_on"], serde_json::json!([]));
    Ok(())
}

#[test]
fn a_member_cannot_wait_on_its_own_milestone() -> TestResult {
    let scratch = folder()?;
    let root = scratch.path();
    project_and_task(root)?;
    write(
        root,
        "items/milestone.md",
        &item("M", "Milestone", "parent = \"P\""),
    )?;
    write(
        root,
        "items/task.md",
        &item(
            "T",
            "Task",
            "parent = \"P\"\nmilestone = \"M\"\nblocked_by = [\"M\"]",
        ),
    )?;
    invalid(root, "milestone-blocker")?;
    Ok(())
}

#[test]
fn portable_repository_scope_accepts_nested_groups() -> TestResult {
    let scratch = folder()?;
    let root = scratch.path();
    write(
        root,
        "items/project.md",
        &item("P", "Project", "repo = \"group/sub/project\""),
    )?;
    assert_eq!(valid(root)?["items"][0]["repo"], "group/sub/project");
    for bad in ["group", "group//project", "group/../project", "group/sub/"] {
        write(
            root,
            "items/project.md",
            &item("P", "Project", &format!("repos = [\"{bad}\"]")),
        )?;
        invalid(root, "repo")?;
    }
    Ok(())
}

#[test]
fn done_rejects_open_acceptance_boxes() -> TestResult {
    let scratch = folder()?;
    let root = scratch.path();
    project_and_task(root)?;
    let text = done("T", "person:editor", "1970-01-01T00:00:00Z");
    write(root, "items/task.md", &text)?;
    valid(root)?;
    write(
        root,
        "items/task.md",
        &(text + "- [ ] `make pages` returns 16.\n"),
    )?;
    invalid(root, "done-when")?;
    Ok(())
}

#[test]
fn future_observations_are_rejected_at_the_supplied_clock() -> TestResult {
    let scratch = folder()?;
    let root = scratch.path();
    project_and_task(root)?;
    write(
        root,
        "items/task.md",
        &done("T", "person:editor", "1970-01-01T07:00:01+07:00"),
    )?;
    invalid(root, "seen")?;
    assert_eq!(json(root, at(1))?["complete"], true);
    Ok(())
}

#[test]
fn lowercase_plan_file_remains_a_legacy_draft_item() -> TestResult {
    let scratch = folder()?;
    let root = scratch.path();
    fs::remove_file(root.join("PLAN.md"))?;
    let fixture = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("fixtures/draft-good");
    for entry in fs::read_dir(fixture)? {
        let entry = entry?;
        let name = if entry.file_name() == "T01.md" {
            "plan.md".into()
        } else {
            entry.file_name()
        };
        fs::copy(entry.path(), root.join(name))?;
    }
    let output = cli(root, &[])?;
    assert!(output.status.success(), "{output:?}");
    Ok(())
}

#[test]
fn large_literal_notes_and_milestone_inheritance_survive_the_report() -> TestResult {
    let scratch = folder()?;
    let root = scratch.path();
    project_and_task(root)?;
    let notes =
        "Ấn bản — 日本語 🖨️ `literal` [proof](https://example.invalid) *ink* # press\n".repeat(48);
    let body = format!("{BODY}\n## Notes\n{notes}");
    for index in 0..210 {
        let key = format!("Batch-{index}");
        let text = item(&key, "Task", "parent = \"P\"").replace(BODY, &body);
        write(root, &format!("items/batch-{index}.md"), &text)?;
    }
    let legacy = done("T", "legacy:unknown", "1970-01-01T00:00:00Z").replace(
        "parent = \"P\"",
        "parent = \"P\"\ndeadline = \"1970-01-02T00:00:00Z\"",
    );
    write(root, "items/task.md", &legacy)?;
    write(
        root,
        "items/milestone.md",
        &item("M", "Milestone", "parent = \"P\"\ntracks = \"T\""),
    )?;
    let report = valid(root)?;
    let entries = report["items"].as_array().expect("items");
    for entry in entries.iter().filter(|entry| {
        entry["key"]
            .as_str()
            .is_some_and(|key| key.starts_with("Batch-"))
    }) {
        assert_eq!(entry["body"], body);
    }
    let milestone = entries
        .iter()
        .find(|entry| entry["key"] == "M")
        .expect("milestone");
    assert_eq!(milestone["deadline"], "1970-01-02T00:00:00Z");
    assert_eq!(milestone["status"], "done");
    assert_eq!(milestone["evidence"], "legacy");
    assert_eq!(report["evaluated_at_unix_seconds"], 0);
    assert_eq!(report["history"], "unavailable");
    assert_eq!(report["counts"]["by_type"]["Task"]["items"], 211);
    assert_eq!(report["counts"]["by_type"]["Task"]["done"], 1);
    assert_eq!(report["counts"]["by_type"]["Milestone"]["done"], 1);
    Ok(())
}

fn done(key: &str, observer: &str, time: &str) -> String {
    item(key, "Task", &format!("parent = \"P\"\nseen = {{ by = \"{observer}\", at = \"{time}\", proof = \"Proof passed\" }}"))
        .replace("status = \"planned\"", "status = \"done\"")
        .replace("- [ ]", "- [x]")
}

#[test]
fn engine_bindings_and_projection_base_accept_design_fields() -> TestResult {
    let scratch = folder()?;
    let root = scratch.path();
    project_and_task(root)?;
    write(
        root,
        "items/milestone.md",
        &item(
            "M",
            "Milestone",
            r#"parent = "P"
[engines.github]
milestone = {number=3, url="https://github.com/paper-mill/catalog/milestone/3"}
"#,
        ),
    )?;
    write(
        root,
        "items/task.md",
        &item(
            "T",
            "Task",
            r#"parent = "P"
[engines.github]
issue = {number=42, url="https://github.com/ink-coop/press/issues/42"}
pulls = [{number=51, url="https://github.com/ink-coop/press/pull/51"}]
[engines.github.base]
deadline = "2027-02-09T16:00:00+07:00"
blocked_by = []
milestone = "M"
[engines.linear]
issue = {number="INK-9", url="https://linear.app/ink-coop/issue/INK-9"}
"#,
        ),
    )?;
    let report = valid(root)?;
    assert_eq!(
        report["items"][0]["engines"]["github"]["milestone"]["number"],
        3
    );
    let task = &report["items"][2];
    assert_eq!(task["engines"]["github"]["base"]["milestone"], "M");
    assert_eq!(
        task["engines"]["github"]["base"]["blocked_by"],
        serde_json::json!([])
    );
    assert_eq!(task["engines"]["github"]["issue"]["number"], 42);
    assert_eq!(task["engines"]["github"]["pulls"][0]["number"], 51);
    assert_eq!(task["engines"]["linear"]["issue"]["number"], "INK-9");
    assert_eq!(task["deadline"], serde_json::Value::Null);
    assert_eq!(task["milestone"], serde_json::Value::Null);
    Ok(())
}

#[test]
fn unknown_engine_fields_point_to_their_own_keys() -> TestResult {
    let scratch = folder()?;
    let root = scratch.path();
    project_and_task(root)?;
    let text = item(
        "T",
        "Task",
        r#"parent = "P"
[engines.github]
issue = {number=1, issue_typo=true}
repo = "ink-coop/press"
repos = ["ink-coop/press"]
owners = ["person:editor"]
parent = "P"
agent = "Owner"
runtime = "cli"
model = "Model"
effort = "high"
review_agent = "reviewer"
review_runtime = "cli"
review_model = "Model"
review_effort = "high"
pulls = [{number=2, pull_typo=true}]
[engines.github.base]
deadlien = "2027-02-09T16:00:00+07:00"
[engines.future.nested]
other_typo = true

[engines.sample]
proof_batch = "proof-8"
"#,
    );
    write(root, "items/task.md", &text)?;
    let report = invalid(root, "engine-field")?;
    let findings = report["findings"].as_array().expect("findings");
    for (key, line_prefix) in [
        ("issue_typo", "issue ="),
        ("repo", "repo ="),
        ("repos", "repos ="),
        ("owners", "owners ="),
        ("parent", "parent ="),
        ("agent", "agent ="),
        ("runtime", "runtime ="),
        ("model", "model ="),
        ("effort", "effort ="),
        ("review_agent", "review_agent ="),
        ("review_runtime", "review_runtime ="),
        ("review_model", "review_model ="),
        ("review_effort", "review_effort ="),
        ("pull_typo", "pulls ="),
        ("deadlien", "deadlien ="),
        ("nested", "[engines.future.nested]"),
        ("proof_batch", "proof_batch ="),
    ] {
        let line = text
            .lines()
            .enumerate()
            .filter(|(_, line)| line.starts_with(line_prefix))
            .map(|(index, _)| index + 1)
            .last()
            .ok_or("expected key in input")?;
        assert!(
            findings.iter().any(|finding| {
                finding["rule"] == "engine-field"
                    && finding["source"]["file"] == "items/task.md"
                    && finding["source"]["line"] == line
                    && finding["message"]
                        .as_str()
                        .is_some_and(|message| message.contains(key))
            }),
            "missing {key} on line {line}: {report:#}"
        );
    }
    Ok(())
}

#[test]
fn blocked_milestone_follows_a_tracked_tasks_hold() -> TestResult {
    let scratch = folder()?;
    let root = scratch.path();
    project_and_task(root)?;
    let milestone = item("M", "Milestone", "parent = \"P\"\ntracks = \"T\"")
        .replace("status = \"planned\"", "status = \"blocked\"");
    write(root, "items/milestone.md", &milestone)?;
    write(
        root,
        "items/task.md",
        &item("T", "Task", "parent = \"P\"\nhold = \"Wait for paper\""),
    )?;
    assert_eq!(valid(root)?["items"][0]["status"], "blocked");
    project_and_task(root)?;
    assert_eq!(valid(root)?["items"][0]["status"], "planned");
    Ok(())
}
