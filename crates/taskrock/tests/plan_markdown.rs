//! The public Markdown reader and CLI against valid plans and broken inputs.

#[path = "plan_markdown/collection.rs"]
mod collection;
#[path = "plan_markdown/graph.rs"]
mod graph;
#[path = "plan_markdown/history.rs"]
mod history;
#[path = "plan_markdown/repairs.rs"]
mod repairs;
#[path = "plan_markdown/right.rs"]
mod right;
#[path = "plan_markdown/right_history.rs"]
mod right_history;
#[path = "plan_markdown/schema.rs"]
mod schema;
#[path = "plan_markdown/wrong.rs"]
mod wrong;

use std::fs;
use std::path::Path;
use std::process::Command;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde_json::Value;
use taskrock::{plan, scratch::Scratch};

type TestResult<T = ()> = Result<T, Box<dyn std::error::Error>>;

const HEAD: &str =
    "+++\nversion = 1\nid = \"paper-fair\"\nzone = \"Asia/Bangkok\"\n+++\n\nPrepare a booklet.\n";
const BODY: &str = "## Outcome\nA printed booklet.\n\n## Done when\n- [ ] `make proof` prints a numbered booklet.\n";

fn folder() -> TestResult<Scratch> {
    let scratch = Scratch::new("plan-markdown")?;
    fs::create_dir(scratch.path().join("items"))?;
    write(scratch.path(), "PLAN.md", HEAD)?;
    Ok(scratch)
}

fn write(root: &Path, file: &str, text: &str) -> std::io::Result<()> {
    fs::write(root.join(file), text)
}

fn item(key: &str, kind: &str, extra: &str) -> String {
    format!(
        "+++\nkey = \"{key}\"\ntype = \"{kind}\"\ntitle = \"Print {key}\"\nstatus = \"planned\"\nconfidence = \"at-risk\"\n{extra}\n+++\n\n{BODY}"
    )
}

fn project_and_task(root: &Path) -> std::io::Result<()> {
    write(root, "items/project.md", &item("P", "Project", ""))?;
    write(root, "items/task.md", &item("T", "Task", "parent = \"P\""))
}

fn at(seconds: u64) -> SystemTime {
    UNIX_EPOCH + Duration::from_secs(seconds)
}

fn json(root: &Path, now: SystemTime) -> TestResult<Value> {
    Ok(serde_json::from_str(&plan::check(root, now).json()?)?)
}

fn valid(root: &Path) -> TestResult<Value> {
    let report = json(root, UNIX_EPOCH)?;
    assert_eq!(report["complete"], true, "{report:#}");
    Ok(report)
}

fn invalid(root: &Path, rule: &str) -> TestResult<Value> {
    let report = json(root, UNIX_EPOCH)?;
    assert_eq!(report["complete"], false, "{report:#}");
    let findings = report["findings"]
        .as_array()
        .ok_or("missing findings array")?;
    assert!(
        findings.iter().any(|finding| finding["rule"] == rule),
        "{rule}: {report:#}"
    );
    Ok(report)
}

fn cli(root: &Path, flags: &[&str]) -> std::io::Result<std::process::Output> {
    Command::new(env!("CARGO_BIN_EXE_taskrock"))
        .arg("check")
        .arg(root)
        .args(flags)
        .output()
}

fn fixture() -> TestResult<Scratch> {
    let scratch = Scratch::new("plan-print-shop")?;
    let source = Path::new(env!("CARGO_MANIFEST_DIR")).join("fixtures/plan-markdown/print-shop");
    copy_directory(&source, scratch.path())?;
    Ok(scratch)
}

fn copy_directory(source: &Path, destination: &Path) -> std::io::Result<()> {
    for entry in fs::read_dir(source)? {
        let entry = entry?;
        let target = destination.join(entry.file_name());
        if entry.file_type()?.is_dir() {
            fs::create_dir(&target)?;
            copy_directory(&entry.path(), &target)?;
        } else {
            fs::copy(entry.path(), target)?;
        }
    }
    Ok(())
}

#[test]
fn frozen_print_shop_matches_the_contract() -> TestResult {
    let scratch = fixture()?;
    let actual = json(scratch.path(), at(1_802_152_800))?;
    let expected: Value =
        serde_json::from_str(include_str!("../fixtures/plan-markdown/print-shop.json"))
            .expect("valid snapshot");
    assert_eq!(actual, expected);
    Ok(())
}

#[test]
fn check_binary_emits_json_and_returns_status_on_findings() -> TestResult {
    let fixture = fixture()?;
    let output = cli(fixture.path(), &["--json"])?;
    assert!(output.status.success(), "{output:?}");
    let report: Value = serde_json::from_slice(&output.stdout).expect("JSON stdout");
    assert_eq!(report["schema_version"], 2);
    assert_eq!(report["counts"]["tasks"], 2);

    let scratch = folder()?;
    let root = scratch.path();
    assert_eq!(
        String::from_utf8_lossy(&cli(root, &[])?.stdout).trim(),
        "OK 0 items"
    );
    write(root, "plan.toml", "legacy draft marker")?;
    let output = cli(root, &["--json"])?;
    assert_eq!(output.status.code(), Some(1));
    let report: Value = serde_json::from_slice(&output.stdout).expect("JSON on failure");
    assert_eq!(report["complete"], false);
    assert_eq!(report["findings"][0]["rule"], "mixed-root");
    assert_eq!(
        report["findings"][0]["source"],
        serde_json::json!({"file":"PLAN.md","line":1})
    );
    Ok(())
}

#[test]
fn header_requires_version_id_zone_and_a_quoted_offset_cutoff() -> TestResult {
    let scratch = folder()?;
    let root = scratch.path();
    for (original, changed, rule) in [
        ("version = 1", "version = 2", "version"),
        ("version = 1", "", "front-matter"),
        ("paper-fair", "paper_fair", "plan-id"),
        ("Asia/Bangkok", "Asia/Nowhere", "zone"),
        (
            "zone = ",
            "cutoff = 2027-02-10T12:00:00+07:00\nzone = ",
            "front-matter",
        ),
        (
            "zone = ",
            "cutoff = \"2027-02-10T12:00:00\"\nzone = ",
            "front-matter",
        ),
        (
            "zone = ",
            "cutoff = \"2027-02-30T12:00:00+07:00\"\nzone = ",
            "front-matter",
        ),
        ("Prepare a booklet.", "", "plan-body"),
        ("+++", "---", "front-matter"),
    ] {
        write(root, "PLAN.md", HEAD)?;
        valid(root)?;
        write(root, "PLAN.md", &HEAD.replace(original, changed))?;
        invalid(root, rule)?;
    }
    write(
        root,
        "PLAN.md",
        &HEAD.replace("zone = ", "cutoff = \"2028-02-29T12:00:00+07:00\"\nzone = "),
    )?;
    valid(root)?;
    Ok(())
}

#[test]
fn walking_is_byte_ordered_recursive_and_ignores_hidden_directories() -> TestResult {
    let scratch = folder()?;
    let root = scratch.path();
    for directory in ["items/a", "items/.notes", "items/_kept"] {
        fs::create_dir(root.join(directory)).expect("item directory");
    }
    write(root, "items/.notes/ignored.md", "not an item")?;
    write(root, "items/_kept/ignored.md", "not an item")?;
    write(root, "items/Z.md", &item("Z", "Project", ""))?;
    write(root, "items/a/child.md", &item("Child", "Project", ""))?;
    write(root, "items/a.md", &item("A", "Project", ""))?;
    write(root, "items/notes.txt", "ordinary extra file")?;
    let report = valid(root)?;
    assert_eq!(report["items"][0]["key"], "Z");
    assert_eq!(report["items"][1]["key"], "A");
    assert_eq!(report["items"][2]["key"], "Child");
    write(root, "items/a/child.md", &item("A", "Project", ""))?;
    invalid(root, "duplicate-key")?;
    Ok(())
}

#[cfg(unix)]
#[test]
fn symlinks_are_refused_without_reading_them() -> TestResult {
    use std::os::unix::fs::symlink;
    let scratch = folder()?;
    let root = scratch.path();
    project_and_task(root)?;
    valid(root)?;
    symlink(root.join("items"), root.join("items/escape")).expect("directory symlink");
    symlink(root.join("missing"), root.join("items/missing.md")).expect("dangling symlink");
    let report = invalid(root, "path")?;
    assert_eq!(report["findings"].as_array().expect("findings").len(), 2);
    fs::rename(root.join("PLAN.md"), root.join("elsewhere.md")).expect("keep original head");
    symlink(root.join("elsewhere.md"), root.join("PLAN.md")).expect("head symlink");
    let output = cli(root, &["--json"])?;
    assert_eq!(output.status.code(), Some(1));
    assert_eq!(
        serde_json::from_slice::<Value>(&output.stdout).expect("report")["plan"],
        Value::Null
    );
    Ok(())
}

#[cfg(target_os = "linux")]
#[test]
fn paths_differing_only_by_case_are_refused() -> TestResult {
    let scratch = folder()?;
    let root = scratch.path();
    write(root, "items/Test.md", &item("A", "Project", ""))?;
    valid(root)?;
    write(root, "items/test.md", &item("B", "Project", ""))?;
    invalid(root, "name-collision")?;
    Ok(())
}
