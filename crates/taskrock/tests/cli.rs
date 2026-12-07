//! The command line of taskrock.

use std::process::Command;

use clap::Parser;
use taskrock::gh::FakeGh;

#[test]
fn version_prints_name_and_version() {
    let output = Command::new(env!("CARGO_BIN_EXE_taskrock"))
        .arg("--version")
        .output()
        .expect("the taskrock binary starts");
    assert!(output.status.success());
    let stdout = String::from_utf8(output.stdout).expect("stdout is UTF-8");
    assert_eq!(stdout.trim(), "taskrock 0.5.2");
}

#[test]
fn help_lists_every_command() {
    let output = Command::new(env!("CARGO_BIN_EXE_taskrock"))
        .arg("--help")
        .output()
        .expect("the taskrock binary starts");
    assert!(output.status.success());
    let stdout = String::from_utf8(output.stdout).expect("stdout is UTF-8");
    for command in [
        "check", "apply", "ready", "claim", "release", "setup", "template", "edit", "pr",
    ] {
        assert!(stdout.contains(command), "help lists {command}");
    }
}

#[test]
fn template_command_prints_the_requested_template() {
    let output = run_binary(&["template", "Bug"]).expect("the taskrock binary starts");
    assert!(output.status.success());
    let stdout = String::from_utf8(output.stdout).expect("stdout is UTF-8");
    assert_eq!(
        stdout,
        "## What happens\n\n\n## Expected\n\n\n## How to reproduce\n\n\n## Environment\n"
    );
}

#[test]
fn no_argument_exits_with_wrong_arguments() {
    let output = Command::new(env!("CARGO_BIN_EXE_taskrock"))
        .output()
        .expect("the taskrock binary starts");
    assert_eq!(output.status.code(), Some(2));
}

#[test]
fn check_config_path_runs_config_validation() {
    let output = Command::new(env!("CARGO_BIN_EXE_taskrock"))
        .current_dir(env!("CARGO_MANIFEST_DIR"))
        .args(["check", "fixtures/config-bad.toml"])
        .output()
        .expect("the taskrock binary starts");
    let stdout = String::from_utf8_lossy(&output.stdout);
    let stderr = String::from_utf8_lossy(&output.stderr);

    assert_eq!(output.status.code(), Some(1));
    assert_eq!(stdout.lines().count(), 3, "{stdout}");
    assert!(
        stdout
            .lines()
            .all(|line| line.starts_with("fixtures/config-bad.toml: "))
    );
    assert_eq!(stderr.trim(), "error: 3 problems in the draft");
}

fn threads_exit_code(args: &[&str]) -> std::io::Result<Option<i32>> {
    let output = Command::new(env!("CARGO_BIN_EXE_taskrock"))
        .args(["pr", "threads", "tailrocks/taskrock#1"])
        .args(args)
        .output()?;
    Ok(output.status.code())
}

#[test]
fn threads_defer_with_a_reason_exits_with_wrong_arguments() {
    assert_eq!(
        threads_exit_code(&["--defer", "--reason", "y"]).expect("the taskrock binary starts"),
        Some(2)
    );
}

#[test]
fn threads_resolve_needs_a_reason_and_a_reason_needs_resolve() {
    assert_eq!(
        threads_exit_code(&["--resolve", "X"]).expect("the taskrock binary starts"),
        Some(2)
    );
    assert_eq!(
        threads_exit_code(&["--reason", "y"]).expect("the taskrock binary starts"),
        Some(2)
    );
}

#[test]
fn release_with_note_posts_before_releasing() {
    const URL: &str = "https://github.com/o/r/issues/7";
    const NOTE: &str = "## Done\n\na\n\n## Verified\n\nb\n\n## State\n\nc\n\n## Next step\n\nd\n";
    let scratch = taskrock::scratch::Scratch::new("cli-release-note").expect("create scratch");
    let note = scratch.write("note.md", NOTE).expect("write note");
    let cli = taskrock::cli::Cli::try_parse_from([
        "taskrock",
        "release",
        URL,
        "--note",
        note.to_str().expect("note path is UTF-8"),
    ])
    .expect("parse release command");
    let gh = FakeGh::new()
        .ok("POST", include_str!("../fixtures/cli-release-comment.json"))
        .ok(
            "graphql",
            include_str!("../fixtures/cli-release-lookup.json"),
        )
        .ok(
            "fields",
            include_str!("../fixtures/cli-release-fields.json"),
        )
        .ok("items", include_str!("../fixtures/cli-release-task.json"))
        .fail("ref/heads", "gh: Not Found (HTTP 404)")
        .ok(
            "fields",
            include_str!("../fixtures/cli-release-fields.json"),
        )
        .ok("PATCH", "");

    assert_eq!(taskrock::run(&cli, &gh).expect("release succeeds"), 0);
    let calls = gh.calls();
    let posted = calls
        .iter()
        .position(|(call, _)| call.contains("POST"))
        .expect("note posted");
    let released = calls
        .iter()
        .position(|(call, _)| call.contains("PATCH"))
        .expect("task released");
    assert!(
        posted < released,
        "note must post before task release: {calls:?}"
    );
}

/// A pull request that is merged, so that no command writes to it.
const MERGED_PULL: &str = "https://github.com/tailrocks/taskrock/pull/153";

fn run_binary(args: &[&str]) -> std::io::Result<std::process::Output> {
    Command::new(env!("CARGO_BIN_EXE_taskrock"))
        .args(args)
        .output()
}

#[test]
#[ignore = "talks to GitHub"]
fn pr_status_json_prints_the_verdict_as_json() {
    let output =
        run_binary(&["pr", "status", MERGED_PULL, "--json"]).expect("the taskrock binary starts");
    assert_eq!(output.status.code(), Some(0));
    let verdict: serde_json::Value =
        serde_json::from_slice(&output.stdout).expect("stdout is JSON");
    assert_eq!(verdict["state"], "MERGED");
}

#[test]
#[ignore = "talks to GitHub"]
fn pr_threads_json_prints_the_report_as_json() {
    let output = run_binary(&["pr", "threads", MERGED_PULL, "--defer", "--json"])
        .expect("the taskrock binary starts");
    assert_eq!(output.status.code(), Some(0));
    let report: serde_json::Value = serde_json::from_slice(&output.stdout).expect("stdout is JSON");
    assert_eq!(report["resolved"], serde_json::json!([]));
    assert_eq!(report["failed"], serde_json::Value::Null);
}

#[test]
#[ignore = "talks to GitHub"]
fn pr_threads_resolve_json_refuses_and_writes_nothing() {
    let output = run_binary(&[
        "pr",
        "threads",
        MERGED_PULL,
        "--resolve",
        "X",
        "--reason",
        "test",
        "--json",
    ])
    .expect("the taskrock binary starts");
    assert_eq!(output.status.code(), Some(3));
    assert_eq!(output.stdout, b"");
}

#[test]
#[ignore = "talks to GitHub"]
fn pr_merge_json_prints_the_report_as_json() {
    let output =
        run_binary(&["pr", "merge", MERGED_PULL, "--json"]).expect("the taskrock binary starts");
    assert_eq!(output.status.code(), Some(0));
    let report: serde_json::Value = serde_json::from_slice(&output.stdout).expect("stdout is JSON");
    assert_eq!(report["outcome"], "already_merged");
}
