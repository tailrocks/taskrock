//! Round 15: the identity is the one `git var GIT_COMMITTER_IDENT` prints, and the only
//! authority is where each `committer.*`, `user.*` and `include*.path` entry comes from
//! (`identity::check`). A file the operator controls is trusted whatever it holds, so Git's own
//! rules for trimming and for ignoring an empty value are never re-derived (I16, I17). A work
//! tree under another tree's `.git` is that tree's content (I15). The origin is a path, not
//! text (I18; the path rows are unit rows, because macOS cannot name such a file). Only the PR repository's own trees can hold what a PR writes, so a
//! dotfiles repository around the home directory is not one (I20, I21).
#![cfg(unix)]

use std::{fs, path::PathBuf};

use crate::scratch::Scratch;

use super::http_remote::{DERIVED, Mode, Run, Server, served_by};
use super::identity_roots::refused_identity;
use super::layouts::report;
use super::operator_git::{COMMITTER, FAIL, Fixture, NO_ATTRIBUTES};
use super::real_git::git;
use super::roots::{Enclosing, enclosed};
use super::wrappers::assert_rows;

const EVIL: &str = "[user]\n\temail = evil@example.com\n\tname = E\n";

/// One restack of `fx` through a fresh server.
fn restack(fx: &Fixture, name: &str, run: Run<'_>) -> (Server, Result<u8, crate::error::Error>) {
    let server = Server::start(fx.out.path(), Mode::Open);
    let result = Run {
        server: Some(&server),
        ..run
    }
    .go(fx);
    report(name, &result);
    (server, result)
}

/// I15: a PR work tree placed under the main tree's `.git` is that tree's content, not
/// `.git`: an operator include of a file in it is refused like the same sibling outside.
#[test]
fn i15_a_linked_tree_under_dot_git_is_not_dot_git() {
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, DERIVED);
    let main = fx.path();
    assert!(git(&main, &["checkout", "-q", "-b", "other"]));
    let sibling = main.join(".git/wt/sib");
    let text = sibling.display().to_string();
    assert!(git(&main, &["worktree", "add", "-q", &text, "feat/child"]));
    fs::write(sibling.join("ident.gitconfig"), EVIL).expect("ident");
    fx.config(
        "include.path",
        &sibling.join("ident.gitconfig").display().to_string(),
    );
    let (server, result) = restack(&fx, "I15", Run::default());
    assert_rows(vec![(
        "I15 include in a linked tree under .git".to_owned(),
        refused_identity(&fx, &server, &result, "ident.gitconfig"),
    )]);
}

/// I16: an empty `committer.*` or `EMAIL` is ignored by Git; the identity it prints is served.
#[test]
fn i16_an_empty_value_git_ignores_is_served() {
    let mut rows = Vec::new();
    for key in ["committer.email", "committer.name"] {
        let fx = Fixture::new(FAIL, NO_ATTRIBUTES, DERIVED);
        fx.config(key, "");
        let (server, result) = restack(&fx, key, Run::default());
        rows.push((
            format!("I16 {key} is empty"),
            served_by(&fx, &server, &result, COMMITTER),
        ));
    }
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, DERIVED);
    let run = Run {
        ambient: vec![("EMAIL", String::new())],
        ..Run::default()
    };
    let (server, result) = restack(&fx, "EMAIL empty", run);
    rows.push((
        "I16 EMAIL is empty".to_owned(),
        served_by(&fx, &server, &result, COMMITTER),
    ));
    assert_rows(rows);
}

/// I17: names and emails that Git 2.41 trims and later Git keeps (a dot at either end) are
/// served as Git prints them, on whichever Git is installed.
#[test]
fn i17_dots_at_the_ends_are_served() {
    let mut rows = Vec::new();
    for (name, email) in [
        ("John Smith Jr.", "n@x.org"),
        (".Smith", "n@x.org"),
        ("N", "n@x.org."),
    ] {
        let fx = Fixture::new(FAIL, NO_ATTRIBUTES, DERIVED);
        fx.config("user.name", name);
        fx.config("user.email", email);
        let (server, result) = restack(&fx, name, Run::default());
        let row = format!("I17 {name:?} <{email}>");
        let wanted = pushed_email(&fx);
        rows.push((row, served_by(&fx, &server, &result, &wanted)));
    }
    assert_rows(rows);
}

/// The email of the commit the origin now holds, which is what Git printed for the identity.
fn pushed_email(fx: &Fixture) -> String {
    let log = super::real_git::Repo(fx.bare()).run(&[
        "log",
        "-1",
        "--format=%ce",
        "refs/heads/feat/child",
    ]);
    log.map_or_else(|_| String::new(), |out| out.text.trim().to_owned())
}

/// A global config holding `text`, and `HOME`, for a row.
fn with_global(fx: &Fixture, text: impl AsRef<[u8]>) -> (&'static str, String) {
    let file = fx.out.path().join("gitconfig");
    fs::write(&file, text).expect("global");
    ("GIT_CONFIG_GLOBAL", file.display().to_string())
}

/// I18: an include path that is not UTF-8 and has nothing to do with the identity is not a
/// reason to refuse.
#[test]
fn i18_an_unrelated_non_utf8_include_is_served() {
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, DERIVED);
    let global = with_global(&fx, b"[include]\n\tpath = /nonexistent/caf\xe9.cfg\n");
    let run = Run {
        ambient: vec![global],
        ..Run::default()
    };
    let (server, result) = restack(&fx, "I18", run);
    assert_rows(vec![(
        "I18 unrelated non-UTF-8 include".to_owned(),
        served_by(&fx, &server, &result, COMMITTER),
    )]);
}

/// I20: the home directory is a repository (dotfiles), with the PR repository inside it. HOME
/// is the operator's own and is served.
#[test]
fn i20_a_home_that_is_a_repository_is_served() {
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, DERIVED);
    let holder = Scratch::new("identity-home").expect("holder");
    let (sub, _bin) = enclosed(&fx, &holder, Enclosing::Repository);
    let home = holder.path().join("super").display().to_string();
    let run = Run {
        ambient: vec![("HOME", home)],
        cwd: Some(sub),
        ..Run::default()
    };
    let (server, result) = restack(&fx, "I20", run);
    assert_rows(vec![(
        "I20 HOME is a repository".to_owned(),
        served_by(&fx, &server, &result, COMMITTER),
    )]);
}

/// I21: an operator include in an enclosing repository that is not the PR repository's (not a
/// superproject) is the operator's own file.
#[test]
fn i21_an_include_in_an_unrelated_enclosing_repository_is_served() {
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, DERIVED);
    let holder = Scratch::new("identity-enclosing-own").expect("holder");
    let (sub, _bin) = enclosed(&fx, &holder, Enclosing::Repository);
    let file: PathBuf = holder.path().join("super/ident.gitconfig");
    fs::write(&file, "[user]\n\temail = own@example.com\n\tname = Own\n").expect("ident");
    assert!(git(
        &sub,
        &["config", "include.path", &file.display().to_string()]
    ));
    let run = Run {
        cwd: Some(sub),
        ..Run::default()
    };
    let (server, result) = restack(&fx, "I21", run);
    assert_rows(vec![(
        "I21 include in an enclosing repository".to_owned(),
        served_by(&fx, &server, &result, "own@example.com"),
    )]);
}
