//! Round 8, decision 6, kept in round 9 (decision 4): an alternate object directory may never lie
//! in a work tree, and a shallow repository is refused. Each is read from the Git directory
//! discovery found, before any program starts: a logging `git` on a clean `PATH` must never run.
#![cfg(unix)]

use std::{fs, path::Path};

use super::http_remote::DERIVED;
use super::layouts::{clone_settings, refused_row};
use super::operator_git::{FAIL, Fixture, NO_ATTRIBUTES};
use super::real_git::git;
use super::wrappers::assert_rows;

/// The fixture's alternates file holds `line`; `<tree>/vendor/objects` exists.
fn alternates_row(name: &str, line: fn(&Fixture) -> String) -> (String, Result<(), String>) {
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, DERIVED);
    fs::create_dir_all(fx.path().join("vendor/objects/pack")).expect("vendor objects");
    let info = fx.path().join(".git/objects/info");
    fs::create_dir_all(&info).expect("info");
    fs::write(info.join("alternates"), format!("{}\n", line(&fx))).expect("alternates");
    refused_row(&fx, name, fx.path(), "vendor/objects")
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
    assert_rows(vec![refused_row(
        &fx,
        "SH1 shallow clone",
        shallow,
        "fetch --unshallow",
    )]);
}
