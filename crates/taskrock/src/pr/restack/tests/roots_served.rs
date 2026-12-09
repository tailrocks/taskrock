//! Round 8 guards (test review A8): the plain forms decision 1 and 2 keep are served, so the
//! byte rules refuse no ordinary layout: a relative plain `core.worktree`, a plain
//! `worktreeConfig`, a linked worktree whose common config names a plain work tree, and a
//! submodule whose Git directory `absorbgitdirs` put in `.git/modules`. Keywords in quoted
//! subsections, values and continued values are no keys (round-8 follow-up).
#![cfg(unix)]

use std::{fs, path::PathBuf};

use super::http_remote::{DERIVED, Mode, Run, Server};
use super::ignored_settings::check;
use super::layouts::{clone_settings, report};
use super::operator_git::{FAIL, Fixture, NO_ATTRIBUTES};
use super::real_git::git;
use super::roots::linked;
use super::wrappers::assert_rows;

fn served(fx: &Fixture, name: &str, cwd: PathBuf) -> (String, Result<(), String>) {
    let server = Server::start(fx.out.path(), Mode::Open);
    let result = Run {
        server: Some(&server),
        cwd: Some(cwd),
        ..Run::default()
    }
    .go(fx);
    report(name, &result);
    (name.to_owned(), check(fx, &server, &result, None))
}

#[test]
fn c3_a_relative_plain_core_worktree_is_served() {
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, DERIVED);
    fs::create_dir_all(fx.path().join("sub")).expect("sub");
    let config = fx.path().join(".git/config");
    let mut text = fs::read_to_string(&config).expect("config");
    text.push_str("[core]\n\tworktree = ../sub\n");
    fs::write(&config, text).expect("relative worktree");
    assert_rows(vec![served(&fx, "C3 worktree = ../sub", fx.path())]);
}

#[test]
fn c4_a_plain_worktree_config_extension_is_served() {
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, DERIVED);
    fx.config("extensions.worktreeConfig", "true");
    assert_rows(vec![served(&fx, "C4 worktreeConfig = true", fx.path())]);
}

#[test]
fn cb2_a_linked_worktree_with_a_plain_common_worktree_is_served() {
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, DERIVED);
    let tree = linked(&fx);
    fx.config("core.worktree", &fx.path().display().to_string());
    assert_rows(vec![served(
        &fx,
        "CB2 linked, common worktree = <main>",
        tree,
    )]);
}

/// CB3: `<repo>/sub` is a submodule clone of the fixture; its Git directory is
/// `.git/modules/sub` with `worktree = ../../../sub`.
#[test]
fn cb3_an_absorbed_submodule_is_served() {
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, DERIVED);
    let from = fx.path().display().to_string();
    let args = [
        "-c",
        "protocol.file.allow=always",
        "submodule",
        "add",
        "-q",
        &from,
        "sub",
    ];
    assert!(git(&fx.path(), &args), "submodule add");
    let sub = fx.path().join("sub");
    let config = fs::read_to_string(fx.path().join(".git/modules/sub/config")).expect("config");
    assert!(
        config.contains("worktree = ../../../sub"),
        "control: {config}"
    );
    clone_settings(&sub);
    assert_rows(vec![served(
        &fx,
        "CB3 absorbed submodule, run from it",
        sub,
    )]);
}

/// Round-8 follow-up: a keyword in a quoted subsection or a value is not a key. Branches named
/// `worktree-x`, `include-y` and `barely` are served.
#[test]
fn k1_branch_names_with_keywords_are_served() {
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, DERIVED);
    for branch in ["worktree-x", "include-y", "barely"] {
        fx.config(&format!("branch.{branch}.remote"), "origin");
        fx.config(
            &format!("branch.{branch}.merge"),
            &format!("refs/heads/{branch}"),
        );
    }
    assert_rows(vec![served(
        &fx,
        "K1 branches worktree-x, include-y, barely",
        fx.path(),
    )]);
}

/// A value continued onto a line that reads like a key is still the value: Git reads no key
/// there, so it is served.
#[test]
fn k2_a_continued_value_is_not_a_key() {
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, DERIVED);
    let config = fx.path().join(".git/config");
    let mut text = fs::read_to_string(&config).expect("config");
    text.push_str("[alias]\n\tshow-tree = !echo \\\n\tWorkTree = elsewhere\n");
    fs::write(&config, text).expect("continued value");
    let shown = std::process::Command::new("git")
        .current_dir(fx.path())
        .args(["config", "alias.show-tree"])
        .output()
        .expect("git config");
    let shown = String::from_utf8_lossy(&shown.stdout);
    assert!(shown.contains("WorkTree"), "control: Git reads {shown:?}");
    assert_rows(vec![served(&fx, "K2 continued value", fx.path())]);
}
