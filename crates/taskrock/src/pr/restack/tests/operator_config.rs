//! A restack must not run a program that the pull request controls. Each `refuses_*` test
//! plants a tracked program, points config at it, and asserts that the marker the program
//! writes (outside the work tree) never appears. The `control_*` tests prove that operator
//! config outside the work tree keeps working through the production spawner.
#![cfg(unix)]

use std::fs;

use super::operator_git::{COMMITTER, FAIL, Fixture, HTTPS, NO_ATTRIBUTES, SSH};
use super::real_git::git;

#[test]
fn gpg_program_from_repository_config_never_runs() {
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, HTTPS);
    fx.config("commit.gpgSign", "true");
    fx.config("gpg.program", "./prog");
    let result = fx.run(&[]);
    fx.assert_never_ran(&result);
}

#[test]
fn clean_filter_from_repository_config_never_runs() {
    let fx = Fixture::new("cat\n", "f filter=x\n", HTTPS);
    // `status` stays clean for a skip-worktree file; only `hash-object` applies the filter.
    // The filter is configured last so that setup never runs it.
    fs::write(fx.path().join("f"), "local\n").expect("local edit");
    assert!(git(&fx.path(), &["update-index", "--skip-worktree", "f"]));
    fx.config("filter.x.clean", "./prog");
    fx.assert_plant_runs(&["hash-object", "f"]);
    let result = fx.run(&[]);
    fx.assert_never_ran(&result);
}

#[test]
fn merge_driver_from_repository_config_never_runs() {
    let fx = Fixture::new(FAIL, "f merge=x\n", HTTPS);
    fx.config("merge.x.driver", "./prog %O %A %B");
    let result = fx.run(&[]);
    fx.assert_never_ran(&result);
}

#[test]
fn textconv_from_repository_config_never_runs() {
    let fx = Fixture::new("cat \"$1\"\n", "f diff=x\n", HTTPS);
    fx.config("diff.x.textconv", "./prog");
    let result = fx.run(&[]);
    fx.assert_never_ran(&result);
}

#[test]
fn include_path_of_a_tracked_file_from_repository_config_never_runs() {
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, SSH);
    fx.config("include.path", "../tracked.gitconfig");
    fx.assert_plant_runs(&["ls-remote", "origin"]);
    let result = fx.run(&[]);
    fx.assert_never_ran(&result);
}

#[test]
fn includeif_onbranch_of_a_tracked_file_from_repository_config_never_runs() {
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, SSH);
    fx.config("includeIf.onbranch:feat/**.path", "../tracked.gitconfig");
    fx.assert_plant_runs(&["ls-remote", "origin"]);
    let result = fx.run(&[]);
    fx.assert_never_ran(&result);
}

#[test]
fn content_operations_ignore_config_injected_through_the_environment() {
    let fx = Fixture::new(FAIL, "f merge=x\n", HTTPS);
    let injected = [
        ("GIT_CONFIG_COUNT", "1".to_owned()),
        ("GIT_CONFIG_KEY_0", "merge.x.driver".to_owned()),
        ("GIT_CONFIG_VALUE_0", "./prog".to_owned()),
    ];
    let result = fx.run(&injected);
    fx.assert_never_ran(&result);
}

#[test]
fn program_keys_the_other_tests_do_not_reach_never_run() {
    let rows = [
        ("core.askPass", "./prog"),
        ("core.alternateRefsCommand", "./prog"),
        ("core.pager", "./prog"),
        ("core.editor", "./prog"),
        ("core.fsmonitor", "./prog"),
        ("core.hooksPath", ".githooks"),
        ("credential.https://github.com.helper", "!./prog"),
        ("gpg.ssh.program", "./prog"),
        ("filter.x.smudge", "./prog"),
    ];
    assert_eq!(rows.len(), 9, "the table must keep all nine keys");
    let mut failing = Vec::new();
    for (key, value) in rows {
        let fx = Fixture::new(FAIL, NO_ATTRIBUTES, HTTPS);
        fx.config(key, value);
        let result = fx.run(&[]);
        let pushed_anyway = result.is_err() && fx.pushed() != fx.old;
        if fx.marker().exists() || pushed_anyway {
            failing.push(format!("{key}: {result:?}"));
        }
    }
    assert!(
        failing.is_empty(),
        "ran or pushed after a refusal:\n{}",
        failing.join("\n")
    );
}

#[test]
fn control_plain_repository_restacks() {
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, HTTPS);
    let result = fx.run(&[]);
    assert!(matches!(result, Ok(0)), "{result:?}");
    fx.assert_pushed_by(COMMITTER);
    assert!(!fx.marker().exists());
}
