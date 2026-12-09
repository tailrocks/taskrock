//! Round 10, item 2: `objects/info/alternates` is read as Git reads it and judged on canonical
//! paths. A line is a path as written (Git does not trim it), so a line with leading or trailing
//! whitespace is refused, and a relative line that leaves the work tree through `..` is not "in"
//! it. A logging `git` on a clean `PATH` must never run for a refusal.
#![cfg(unix)]

use std::{fs, os::unix::fs::symlink};

use super::http_remote::{DERIVED, Run};
use super::layouts::{refused_row, serve_row};
use super::operator_git::{COMMITTER, FAIL, Fixture, NO_ATTRIBUTES};
use super::wrappers::assert_rows;

/// A fixture whose alternates file holds `text`, with an object store in the tree
/// (`<tree>/vendor/objects`) and another outside it (`<out>/store/objects`).
fn with_alternates(text: impl AsRef<[u8]>) -> Fixture {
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

/// AL5: a line written with a leading or trailing blank, or only a blank, is refused whatever
/// it resolves to: Git would read the blank as part of the name.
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

/// AL6 (round 11): Git reads a line as a C string, so a NUL ends it, while a path resolver
/// keeps the NUL inside one component and lets a later `..` pop it. `../../vendor/objects` is
/// inside the tree, and the text after the NUL walks the other way. Any NUL, and any CR, in the
/// file is refused whatever it would resolve to, comments included.
#[test]
fn al6_a_nul_or_cr_in_the_file_is_refused() {
    let rows = [
        (
            "AL6 NUL then .. climbing out of the tree",
            "../../vendor/objects\0/../../../../x\n",
        ),
        ("AL6 NUL at the end of a path", "../../vendor/objects\0\n"),
        ("AL6 NUL in a comment", "# note\0\n../../../store/objects\n"),
        ("AL6 CR in a comment", "# note\r\n../../../store/objects\n"),
        ("AL6 CRLF after a path", "../../../store/objects\r\n"),
    ]
    .into_iter()
    .map(|(name, text)| {
        let fx = with_alternates(text);
        refused_row(&fx, name, fx.path(), "NUL or carriage return")
    })
    .collect();
    assert_rows(rows);
}

/// AL7 (round 11): the primary store is `<common>/objects` itself. A `.git/objects` that is a
/// link, or resolves anywhere else, makes the private repository borrow another directory, so
/// it is refused whether the target is in the tree or outside it.
#[test]
fn al7_a_primary_store_that_is_a_link_is_refused() {
    let rows = ["tree", "outside"]
        .into_iter()
        .map(|place| {
            let fx = with_alternates("");
            let real = match place {
                "tree" => fx.path().join("vendor/objects-real"),
                _ => fx.out.path().join("store-real"),
            };
            let objects = fx.path().join(".git/objects");
            fs::create_dir_all(real.parent().expect("parent")).expect("parent");
            fs::rename(&objects, &real).expect("move the store");
            symlink(&real, &objects).expect("link");
            let name = format!("AL7 .git/objects is a link to a store {place} the tree");
            refused_row(&fx, &name, fx.path(), "object directory")
        })
        .collect();
    assert_rows(rows);
}

/// AL8 (round 11): a quoted line and a file that is not UTF-8 are refused whatever they would
/// resolve to. Git unquotes the first and reads the second as raw bytes; restack does neither.
#[test]
fn al8_a_quoted_or_non_utf8_alternates_file_is_refused() {
    let rows = [
        (
            "AL8 quoted line outside the tree",
            b"\"../../../store/objects\"\n".to_vec(),
            "quoted",
        ),
        (
            "AL8 quoted line into the tree",
            b"\"../../vendor/objects\"\n".to_vec(),
            "quoted",
        ),
        (
            "AL8 path that is not UTF-8",
            b"../../../store/objects\xff\n".to_vec(),
            "UTF-8",
        ),
    ]
    .into_iter()
    .map(|(name, bytes, named)| {
        let fx = with_alternates(bytes);
        refused_row(&fx, name, fx.path(), named)
    })
    .collect();
    assert_rows(rows);
}
