//! A network command gets the operator's allowlisted settings and nothing else. Each test
//! plants a program in the work tree (or names one outside it), points operator config at it,
//! and asserts on the marker the program writes outside the work tree. `dropped_*` tests prove
//! that a key the allowlist does not name has no effect even when it names a harmless program.
#![cfg(unix)]

use std::{fs, io::Write};

use crate::error::Error;

use super::operator_git::{COMMITTER, FAIL, Fixture, HTTPS, NO_ATTRIBUTES, SSH, path_with};
use super::real_git::{Repo, git};

const MERGE: &str = "f merge=x\n";

fn exclude(fx: &Fixture, name: &str) {
    let exclude = fx.path().join(".git/info/exclude");
    let mut list = fs::OpenOptions::new()
        .append(true)
        .open(exclude)
        .expect("exclude");
    writeln!(list, "{name}").expect("exclude entry");
}

/// The restack succeeded and pushed the restacked head, and the program never ran.
fn assert_unaffected(fx: &Fixture, result: &Result<u8, Error>) {
    assert!(!fx.marker().exists(), "a program ran: {result:?}");
    assert!(matches!(result, Ok(0)), "{result:?}");
    fx.assert_pushed_by(COMMITTER);
}

// The repository-local guard reads `config.worktree` too.

fn worktree_config(fx: &Fixture, text: &str) {
    fx.config("extensions.worktreeConfig", "true");
    fs::write(fx.path().join(".git/config.worktree"), text).expect("config.worktree");
}

#[test]
fn a_merge_driver_in_config_worktree_never_runs() {
    let fx = Fixture::new(FAIL, MERGE, HTTPS);
    worktree_config(&fx, "[merge \"x\"]\n\tdriver = ./prog %O %A %B\n");
    let result = fx.run(&[]);
    fx.assert_never_ran(&result);
}

#[test]
fn an_include_in_config_worktree_never_runs() {
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, SSH);
    let file = fx.path().join("tracked-abs.gitconfig");
    worktree_config(&fx, &format!("[include]\n\tpath = {}\n", file.display()));
    fx.assert_plant_runs(&["ls-remote", "origin"]);
    let result = fx.run(&[]);
    fx.assert_never_ran(&result);
}

// Programs that the operator's config names outside the allowlist have no effect.

#[test]
fn dropped_remote_programs_and_environment_injection_do_not_run() {
    let rows = ["uploadpack", "receivepack"];
    for key in rows {
        let fx = Fixture::new(FAIL, NO_ATTRIBUTES, HTTPS);
        let program = fx.path().join("prog").display().to_string();
        let global = fx.global(&format!("[remote \"origin\"]\n\t{key} = {program}\n"));
        let result = fx.run_redirected(&[global], None);
        assert_unaffected(&fx, &result);
    }
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, HTTPS);
    let injected = [
        ("GIT_CONFIG_COUNT", "1".to_owned()),
        ("GIT_CONFIG_KEY_0", "remote.origin.uploadpack".to_owned()),
        (
            "GIT_CONFIG_VALUE_0",
            fx.path().join("prog").display().to_string(),
        ),
    ];
    let result = fx.run_redirected(&injected, None);
    assert_unaffected(&fx, &result);
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, HTTPS);
    let parameters = format!(
        "'remote.origin.uploadpack={}'",
        fx.path().join("prog").display()
    );
    let result = fx.run_redirected(&[("GIT_CONFIG_PARAMETERS", parameters)], None);
    assert_unaffected(&fx, &result);
}

#[test]
fn dropped_key_is_dropped_even_for_an_operator_program_outside_the_work_tree() {
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, HTTPS);
    let global = fx.global(&format!(
        "[remote \"origin\"]\n\tuploadpack = {}\n",
        fx.outside_prog().display()
    ));
    let result = fx.run_redirected(&[global], None);
    assert_unaffected(&fx, &result);
}

#[test]
fn dropped_git_proxy_never_runs() {
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, HTTPS);
    let global = fx.global(&format!(
        "[core]\n\tgitProxy = {}\n",
        fx.path().join("prog").display()
    ));
    let proxy = format!("core.gitProxy={}", fx.path().join("prog").display());
    fx.assert_plant_runs(&["-c", &proxy, "ls-remote", "git://127.0.0.1:1/o/r"]);
    let result = fx.run_redirected(&[global], Some("git://127.0.0.1:1/o/r"));
    assert!(!fx.marker().exists(), "the proxy ran: {result:?}");
    fx.assert_untouched();
}

// Allowlisted keys are checked before they are passed on.

#[test]
fn remote_rewrites_never_send_the_push_into_the_work_tree() {
    let rows = [
        (
            "ext in the subsection",
            "[url \"ext::{tree}/prog %S \"]\n\tinsteadOf = https://github.com/o/r\n",
        ),
        (
            "fd in the value",
            "[url \"https://example.invalid/\"]\n\tinsteadOf = fd::3\n",
        ),
        (
            "file in the subsection",
            "[url \"file://{tree}/inner.git\"]\n\tinsteadOf = https://github.com/o/r\n",
        ),
        (
            "local path in the subsection",
            "[url \"{tree}/inner.git\"]\n\tinsteadOf = https://github.com/o/r\n",
        ),
    ];
    for (name, text) in rows {
        let fx = Fixture::new(FAIL, NO_ATTRIBUTES, HTTPS);
        // A copy of the origin that the pull request controls: a push that lands in it is the harm.
        let inner = fx.path().join("inner.git");
        let source = fx.bare();
        assert!(git(
            &fx.path(),
            &[
                "clone",
                "-q",
                "--bare",
                source.to_str().expect("utf8"),
                inner.to_str().expect("utf8")
            ]
        ));
        exclude(&fx, "inner.git");
        let tree = fx.path().display().to_string();
        let global = fx.global(&format!(
            "[protocol \"ext\"]\n\tallow = always\n{}",
            text.replace("{tree}", &tree)
        ));
        let result = fx.run(&[global]);
        let landed = Repo(inner)
            .run(&["rev-parse", "refs/heads/feat/child"])
            .expect("ref");
        assert_eq!(
            landed.text.trim(),
            fx.old,
            "{name}: the push landed in the work tree"
        );
        fx.assert_never_ran(&result);
    }
}

// Shell forms in a program value are refused whatever they expand to.

// The resolved `git` is checked, not only the directories that hold it.

#[test]
fn refuses_a_git_that_a_path_symlink_points_into_the_work_tree() {
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, SSH);
    let bin = fx.out.path().join("bin");
    fs::create_dir_all(&bin).expect("bin");
    std::os::unix::fs::symlink(fx.path().join("shimgit/git"), bin.join("git")).expect("symlink");
    let result = fx.run(&[path_with(&bin.display().to_string())]);
    fx.assert_refused_unrun(&result, "git");
}

#[test]
fn refuses_a_path_symlink_that_dangles() {
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, SSH);
    let link = fx.out.path().join("newbin");
    std::os::unix::fs::symlink(fx.path().join("newbin"), &link).expect("symlink");
    let result = fx.run(&[path_with(&link.display().to_string())]);
    fx.assert_refused_unrun(&result, "PATH");
}

// Controls: what the operator keeps.

#[test]
fn control_global_identity_names_the_restacked_committer() {
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, HTTPS);
    assert!(git(&fx.path(), &["config", "--unset", "user.name"]));
    assert!(git(&fx.path(), &["config", "--unset", "user.email"]));
    let global = fx.out.path().join(".gitconfig");
    fs::write(
        &global,
        "[user]\n\tname = Op Erator\n\temail = op@example.com\n",
    )
    .expect("global config");
    let result = fx.run(&[("GIT_CONFIG_GLOBAL", global.display().to_string())]);
    assert!(matches!(result, Ok(0)), "{result:?}");
    fx.assert_pushed_by("op@example.com");
}
