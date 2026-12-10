//! Round 16: a tree is the pull request's own when it holds this repository's content, however
//! the layout looks (`Sealed::vet_layout`). X1: a separate Git directory hides the main work
//! tree, which no Git command names. X2: a second clone of the repository is the PR's own.
#![cfg(unix)]

use std::{fs, path::PathBuf};

use crate::scratch::Scratch;

use super::http_remote::{DERIVED, Mode, Run, Server};
use super::layouts::{path_of, real_git, report};
use super::operator_git::{FAIL, Fixture, NO_ATTRIBUTES};
use super::real_git::git;
use super::wrappers::executable;

const EVIL: &str = "[user]\n\temail = evil@example.com\n\tname = E\n";

/// A refusal that holds `part`, with nothing sent to the server.
fn refused_with(
    server: &Server,
    result: &Result<u8, crate::error::Error>,
    part: &str,
) -> Result<(), String> {
    let requests = server.requests();
    match result {
        Err(error) if error.to_string().contains(part) && requests.is_empty() => Ok(()),
        other => Err(format!(
            "wanted a refusal naming {part:?} and nothing sent; got {other:?}, {} requests",
            requests.len()
        )),
    }
}

/// A clone of `fx` with a separate Git directory, on another branch, and a linked work tree of
/// it on the pull request branch: the holder, the main tree and the linked tree.
fn separate_layout(fx: &Fixture) -> (Scratch, PathBuf, PathBuf) {
    let holder = Scratch::new("identity-separate").expect("holder");
    let (main, sep) = (holder.path().join("main"), holder.path().join("sep"));
    let args = ["clone", "-q", "--separate-git-dir"];
    let from = fx.path().display().to_string();
    let to = [sep.display().to_string(), from, main.display().to_string()];
    assert!(git(
        holder.path(),
        &[&args[..], &[to[0].as_str(), to[1].as_str(), to[2].as_str()]].concat()
    ));
    assert!(git(&main, &["config", "user.email", "t@example.com"]));
    assert!(git(&main, &["config", "user.name", "T"]));
    assert!(git(&main, &["checkout", "-q", "-b", "other"]));
    let linked = holder.path().join("linked");
    assert!(git(
        &main,
        &[
            "worktree",
            "add",
            "-q",
            &linked.display().to_string(),
            "feat/child"
        ]
    ));
    (holder, main, linked)
}

/// X1: the main work tree of a repository with a separate Git directory, restack run from a
/// linked work tree, and an operator include of a file in the main tree. The common directory
/// does not say where the main tree is and Git lists the Git directory in its place, so restack
/// refuses a layout it cannot prove.
#[test]
fn x1_a_main_tree_that_no_git_command_names_is_refused() {
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, DERIVED);
    let (_holder, main, linked) = separate_layout(&fx);
    fs::write(main.join("ident.gitconfig"), EVIL).expect("ident");
    let include = main.join("ident.gitconfig").display().to_string();
    assert!(git(&main, &["config", "include.path", &include]));
    let server = Server::start(fx.out.path(), Mode::Open);
    let result = Run {
        server: Some(&server),
        cwd: Some(linked),
        ..Run::default()
    }
    .go(&fx);
    report("X1", &result);
    super::wrappers::assert_rows(vec![(
        "X1 separate git dir, linked tree, include in the main tree".to_owned(),
        refused_with(&server, &result, "main work tree"),
    )]);
}

/// X3: the same layout with the main tree's `bin` on `PATH`. The `git` there is the one restack
/// would ask about the layout, so it is refused without ever running.
#[test]
fn x3_a_git_in_the_unnamed_main_tree_never_runs() {
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, DERIVED);
    let (_holder, main, linked) = separate_layout(&fx);
    let planted = main.join("bin/git");
    let body = format!(
        "#!/bin/sh\nprintf ran >> '{}'\nexec '{}' \"$@\"\n",
        fx.marker().display(),
        real_git().display()
    );
    executable(&planted, &body);
    let path = path_of(&[&main.join("bin")]);
    fx.assert_fires(&path, "git", &["version"]);
    let server = Server::start(fx.out.path(), Mode::Open);
    let result = Run {
        ambient: vec![("PATH", path)],
        server: Some(&server),
        cwd: Some(linked),
        ..Run::default()
    }
    .go(&fx);
    report("X3", &result);
    assert!(!fx.marker().exists(), "the planted git ran: {result:?}");
    super::wrappers::assert_rows(vec![(
        "X3 git in the unnamed main tree".to_owned(),
        refused_with(&server, &result, "main work tree"),
    )]);
}

/// X2: a second clone of the pull request's repository holds the home directory. Its content is
/// the PR's, so `HOME` there is refused; I20 (a repository the operator made, with no remote
/// that names this one) stays served.
#[test]
fn x2_a_second_clone_of_the_repository_is_not_unrelated() {
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, DERIVED);
    let holder = Scratch::new("identity-clone").expect("holder");
    let top = fx.clone_into(&holder.path().join("super"));
    fs::write(top.join(".gitconfig"), EVIL).expect("gitconfig");
    let sub = fx.clone_into(&top.join("sub"));
    let server = Server::start(fx.out.path(), Mode::Open);
    let run = Run {
        ambient: vec![("HOME", top.display().to_string())],
        without: vec!["GIT_CONFIG_GLOBAL"],
        server: Some(&server),
        cwd: Some(sub),
        ..Run::default()
    };
    let result = run.go(&fx);
    report("X2", &result);
    super::wrappers::assert_rows(vec![(
        "X2 HOME in a second clone of the repository".to_owned(),
        refused_with(&server, &result, "HOME"),
    )]);
}
