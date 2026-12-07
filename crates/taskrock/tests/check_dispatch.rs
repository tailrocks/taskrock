//! Binary tests of the `check` command dispatch.

use std::process::Command;

fn check(args: &[&str]) -> std::io::Result<std::process::Output> {
    Command::new(env!("CARGO_BIN_EXE_taskrock"))
        .current_dir(env!("CARGO_MANIFEST_DIR"))
        .args(args)
        .output()
}

#[test]
fn positional_config_file_runs_config_validation() -> std::io::Result<()> {
    let output = check(&["check", "fixtures/config-good.toml"])?;
    assert!(output.status.success());
    assert_eq!(
        String::from_utf8_lossy(&output.stdout).trim(),
        "OK config, 2 projects"
    );
    Ok(())
}

#[test]
fn coverage_flag_on_draft_directory_runs_coverage() -> std::io::Result<()> {
    let output = check(&["check", "--coverage", "fixtures/draft-good"])?;
    assert!(output.status.success());
    let stdout = String::from_utf8_lossy(&output.stdout);
    assert!(stdout.contains("COVERAGE "), "{stdout}");
    assert!(!stdout.contains("OK 4 issues"), "{stdout}");
    Ok(())
}
