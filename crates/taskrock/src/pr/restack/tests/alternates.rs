//! Round 10, item 2: `objects/info/alternates` is read as Git reads it and judged on canonical
//! paths. A line is a path as written (Git does not trim it), so a line with leading or trailing
//! whitespace is refused, and a relative line that leaves the work tree through `..` is not "in"
//! it. A logging `git` on a clean `PATH` must never run for a refusal.
#![cfg(unix)]

use std::fs;

use super::http_remote::{DERIVED, Run};
use super::layouts::{refused_row, serve_row};
use super::operator_git::{COMMITTER, FAIL, Fixture, NO_ATTRIBUTES};
use super::wrappers::assert_rows;

/// A fixture whose alternates file holds `text`, with an object store in the tree
/// (`<tree>/vendor/objects`) and another outside it (`<out>/store/objects`).
fn with_alternates(text: &str) -> Fixture {
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, DERIVED);
    for dir in [
        fx.path().join("vendor/objects/pack"),
        fx.out.path().join("store/objects/pack"),
    ] {
        fs::create_dir_all(dir).expect("store");
    }
    let info = fx.path().join(".git/objects/info");
    fs::create_dir_all(&info).expect("info");
    fs::write(info.join("alternates"), text).expect("alternates");
    fx
}

/// AL4: `../../../store/objects` leaves `<tree>/.git/objects` for `<out>/store/objects`. Spelled
/// from the tree it begins with the tree, and it is outside it.
#[test]
fn al4_a_relative_alternate_that_leaves_the_tree_is_served() {
    let fx = with_alternates("../../../store/objects\n");
    let row = serve_row(
        &fx,
        "AL4 relative alternate outside the tree",
        Run::default(),
        COMMITTER,
    );
    assert_rows(vec![row]);
}

/// AL5: a line written with a leading or trailing blank, a trailing carriage return, or only a
/// blank, is refused whatever it resolves to: Git would read the blank as part of the name.
#[test]
fn al5_a_line_with_whitespace_is_refused() {
    let rows = [
        (
            "AL5 leading space, resolves outside once trimmed",
            " ../../../store/objects\n",
        ),
        (
            "AL5 leading space, resolves into the tree once read",
            " ../../vendor/objects\n",
        ),
        ("AL5 trailing space", "../../../store/objects \n"),
        ("AL5 trailing carriage return", "../../../store/objects\r\n"),
        ("AL5 a blank line", " \n"),
        ("AL5 a leading tab", "\t../../../store/objects\n"),
    ]
    .into_iter()
    .map(|(name, text)| {
        let fx = with_alternates(text);
        refused_row(&fx, name, fx.path(), "whitespace")
    })
    .collect();
    assert_rows(rows);
}
