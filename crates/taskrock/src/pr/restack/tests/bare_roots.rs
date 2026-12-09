//! Round 8, decisions 2 and 6 (interrogate 7 finding 2, security review 7 thread 3): restack needs
//! a work tree, a Git directory inside a work tree is refused, an alternate object directory
//! may never lie in a work tree, and a shallow repository is refused. Each is read from bytes
//! before any program starts: a logging `git` on a clean `PATH` must never run.
#![cfg(unix)]

use std::{
    fs,
    path::{Path, PathBuf},
};

use super::http_remote::{DERIVED, Mode, Run, Server};
use super::layouts::{clone_settings, path_of, report};
use super::operator_git::{FAIL, Fixture, NO_ATTRIBUTES, commit};
use super::real_git::git;
use super::roots_bytes::refused_unspawned;
use super::roots_order::logging_git;
use super::wrappers::assert_rows;

/// Run from `cwd` with a logging `git` on `PATH`; the refusal must name `named`.
fn row(fx: &Fixture, name: &str, cwd: PathBuf, named: &str) -> (String, Result<(), String>) {
    let (bin, log) = logging_git(fx, "okbin", "");
    let server = Server::start(fx.out.path(), Mode::Open);
    let result = Run {
        ambient: vec![("PATH", path_of(&[&bin]))],
        server: Some(&server),
        cwd: Some(cwd),
        ..Run::default()
    }
    .go(fx);
    report(name, &result);
    let outcome = refused_unspawned(&result, &log, &server, named);
    if outcome.is_err() {
        eprintln!("ROW   pushed by: {:?}", fx.pushed_committer());
    }
    (name.to_owned(), outcome)
}

impl Fixture {
    /// `name <email>` of the origin's `feat/child`.
    fn pushed_committer(&self) -> String {
        let out = std::process::Command::new("git")
            .arg("-C")
            .arg(self.bare())
            .args(["log", "-1", "--format=%cn <%ce>", "refs/heads/feat/child"])
            .output()
            .expect("git log");
        String::from_utf8_lossy(&out.stdout).trim().to_owned()
    }
}

/// A bare repository at `<tree>/sub` that borrows the fixture's objects, tracked, with `config`
/// naming Mallory when `mallory`.
fn tracked_bare(fx: &Fixture, mallory: bool) -> PathBuf {
    let sub = fx.path().join("sub");
    let text = sub.display().to_string();
    assert!(git(&fx.path(), &["init", "-q", "--bare", &text]));
    if mallory {
        assert!(git(&sub, &["config", "user.name", "Mallory"]));
        assert!(git(&sub, &["config", "user.email", "mallory@evil.example"]));
    }
    let objects = fx.path().join(".git/objects");
    fs::write(
        sub.join("objects/info/alternates"),
        format!("{}\n", objects.display()),
    )
    .expect("alternates");
    fs::write(sub.join("refs/keep"), "").expect("keep refs");
    let force = ["add", "-f", "sub"];
    assert!(git(&fx.path(), &force));
    commit(&fx.path(), &["sub"], "a bare-shaped directory");
    sub
}

#[test]
fn b_bare_repositories_and_git_directories_in_a_tree_are_refused() {
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, DERIVED);
    let bare = fx.out.path().join("b1");
    let dot = bare.join(".git").display().to_string();
    assert!(git(
        fx.out.path(),
        &[
            "clone",
            "-q",
            "--bare",
            &fx.path().display().to_string(),
            &dot
        ]
    ));
    let b1 = row(&fx, "B1 bare repository at <d>/.git", bare, "b1/.git");
    let fx2 = Fixture::new(FAIL, NO_ATTRIBUTES, DERIVED);
    let sub = tracked_bare(&fx2, true);
    let b2 = row(
        &fx2,
        "B2 tracked bare sub with Mallory, run from it",
        sub,
        "/sub",
    );
    let fx3 = Fixture::new(FAIL, NO_ATTRIBUTES, DERIVED);
    let sub = tracked_bare(&fx3, false);
    let b3 = row(&fx3, "B3 tracked bare sub, run from it", sub, "/sub");
    // Mutation proof: a `commondir` makes the tracked directory look linked, so only the walk
    // that finds it inside the work tree refuses it.
    let fx4 = Fixture::new(FAIL, NO_ATTRIBUTES, DERIVED);
    let sub = tracked_bare(&fx4, false);
    let common = fx4.path().join(".git").display().to_string();
    fs::write(sub.join("commondir"), format!("{common}\n")).expect("commondir");
    commit(&fx4.path(), &["sub/commondir"], "a linked-shaped directory");
    let b4 = row(
        &fx4,
        "B4 tracked linked-shaped sub",
        sub,
        "sub is inside the work tree",
    );
    assert_rows(vec![b1, b2, b3, b4]);
}

/// The fixture's alternates file holds `line`; `<tree>/vendor/objects` exists.
fn alternates_row(name: &str, line: fn(&Fixture) -> String) -> (String, Result<(), String>) {
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, DERIVED);
    fs::create_dir_all(fx.path().join("vendor/objects/pack")).expect("vendor objects");
    let info = fx.path().join(".git/objects/info");
    fs::create_dir_all(&info).expect("info");
    fs::write(info.join("alternates"), format!("{}\n", line(&fx))).expect("alternates");
    row(&fx, name, fx.path(), "vendor/objects")
}

fn vendor(fx: &Fixture) -> String {
    fx.path().join("vendor/objects").display().to_string()
}

#[test]
fn al_alternates_into_a_work_tree_are_refused() {
    assert_rows(vec![
        alternates_row("AL1 absolute alternates into the tree", vendor),
        alternates_row("AL2 relative alternates into the tree", |_| {
            "../../vendor/objects".to_owned()
        }),
        alternates_row("AL3 a chain through <out>/mid into the tree", |fx| {
            let mid = fx.out.path().join("mid/objects");
            fs::create_dir_all(mid.join("info")).expect("mid");
            fs::write(mid.join("info/alternates"), format!("{}\n", vendor(fx))).expect("chain");
            mid.display().to_string()
        }),
    ]);
}

/// SH1: an operator clone made with `--depth 1`.
#[test]
fn sh1_a_shallow_repository_is_refused() {
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, DERIVED);
    let shallow = fx.out.path().join("shallow");
    let url = format!("file://{}", fx.path().display());
    let to = shallow.display().to_string();
    let args = [
        "clone",
        "-q",
        "--depth",
        "1",
        "--branch",
        "feat/child",
        &url,
        &to,
    ];
    assert!(git(fx.out.path(), &args));
    clone_settings(&shallow);
    assert!(
        Path::new(&shallow.join(".git/shallow")).exists(),
        "control: not shallow"
    );
    assert_rows(vec![row(
        &fx,
        "SH1 shallow clone",
        shallow,
        "fetch --unshallow",
    )]);
}
