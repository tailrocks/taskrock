//! Round 9, decision 2: every `PATH` entry is checked against every root before any program
//! starts. The roots come from paths alone: the work tree, the Git directory and the common
//! directory, the main tree, each linked tree, and every ancestor of the operator's directory
//! that holds a `.git` entry. An entry in any of them is refused whichever program it holds and
//! however it is spelled, and a clean `git` listed before it is never run.
#![cfg(unix)]

use std::{fs, os::unix::fs::symlink, path::PathBuf};

use crate::scratch::Scratch;

use super::http_remote::{DERIVED, Mode, Run, Server};
use super::layouts::{bare_layout, logging_git, path_of, refused_unspawned, report};
use super::operator_git::{FAIL, Fixture, NO_ATTRIBUTES};
use super::roots::{Enclosing, enclosed, linked};
use super::wrappers::{assert_rows, check_served, executable};

/// A row: the operator's directory and the `PATH` entry to refuse, made from a fresh fixture.
type Layout = (&'static str, fn(&Fixture, &Scratch) -> (PathBuf, PathBuf));

const LAYOUTS: [Layout; 10] = [
    ("the work tree", |fx, _| (fx.path(), fx.path().join("bin"))),
    ("a symlink alias of the tree", |fx, _| {
        symlink(fx.path(), fx.out.path().join("alias")).expect("alias");
        (fx.path(), fx.out.path().join("alias/bin"))
    }),
    ("the .git directory", |fx, _| {
        (fx.path(), fx.path().join(".git/bin"))
    }),
    ("a linked sibling tree, from the main tree", |fx, _| {
        let tree = linked(fx);
        (fx.path(), tree.join("bin"))
    }),
    ("the main tree, from a linked tree", |fx, _| {
        let tree = linked(fx);
        (tree, fx.path().join("bin"))
    }),
    ("the .bare common directory", |fx, _| {
        let (proj, feat) = bare_layout(fx);
        (feat, proj.join(".bare/bin"))
    }),
    ("the .bare project tree", |fx, _| {
        let (proj, feat) = bare_layout(fx);
        (feat, proj.join("bin"))
    }),
    ("a worktree of the .bare layout", |fx, _| {
        let (_, feat) = bare_layout(fx);
        (feat.clone(), feat.join("bin"))
    }),
    ("a Git directory kept outside the tree", |fx, _| {
        let separate = fx.out.path().join("separate");
        fs::rename(fx.path().join(".git"), &separate).expect("move");
        fs::write(
            fx.path().join(".git"),
            format!("gitdir: {}\n", separate.display()),
        )
        .expect("pointer");
        (fx.path(), separate.join("bin"))
    }),
    ("an enclosing checkout", |fx, holder| {
        let (sub, bin) = enclosed(fx, holder, Enclosing::Repository);
        (sub, bin)
    }),
];

/// One row for `program` (`git` or `gh`): the entry holds only that program, listed after a
/// clean logging `git`. Nothing starts and nothing is sent.
fn refused(layout: &Layout, program: &str) -> (String, Result<(), String>) {
    let name = format!("{} ({program})", layout.0);
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, DERIVED);
    let holder = Scratch::new("path-guard").expect("holder");
    let (cwd, entry) = layout.1(&fx, &holder);
    executable(
        &entry.join(program),
        &format!(
            "#!/bin/sh\nprintf ran >> '{}'\nexit 1\n",
            fx.marker().display()
        ),
    );
    let (clean, log) = logging_git(&fx, "clean", "");
    let server = Server::start(fx.out.path(), Mode::Open);
    let result = Run {
        ambient: vec![("PATH", path_of(&[&clean, &entry]))],
        server: Some(&server),
        cwd: Some(cwd),
        ..Run::default()
    }
    .go(&fx);
    report(&name, &result);
    let named = format!("PATH entry {}", entry.display());
    let outcome = refused_unspawned(&result, &log, &server, &named).and_then(|()| {
        super::layouts::refused_with(&result, &["inside the work tree"])?;
        (!fx.marker().exists())
            .then_some(())
            .ok_or_else(|| "the planted program ran".to_owned())
    });
    (name, outcome)
}

#[test]
fn p1_path_entries_in_every_root_refuse_before_any_spawn() {
    let rows = LAYOUTS
        .iter()
        .flat_map(|layout| ["git", "gh"].map(|program| refused(layout, program)))
        .collect();
    assert_rows(rows);
}

/// The twin of every row: the same entry in a directory outside every root is served.
#[test]
fn p1_twin_an_entry_outside_every_root_is_served() {
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, DERIVED);
    let entry = fx.out.path().join("elsewhere/bin");
    for program in ["git", "gh"] {
        executable(&entry.join(program), "#!/bin/sh\nexit 1\n");
    }
    let (clean, _) = logging_git(&fx, "clean", "");
    let server = Server::start(fx.out.path(), Mode::Open);
    let result = Run {
        ambient: vec![("PATH", path_of(&[&clean, &entry]))],
        server: Some(&server),
        ..Run::default()
    }
    .go(&fx);
    report("P1 twin", &result);
    let outcome = check_served(&fx, &result);
    fs::remove_dir_all(fx.out.path().join("elsewhere")).ok();
    assert_rows(vec![("P1 twin".to_owned(), outcome)]);
}
